import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma.js';
import { ApiError, asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { validateBody } from '../middleware/validate.js';
import { serializeProfile } from '../serializers.js';
import { FULL_NAME_MAX } from '../auth/profileFields.js';
import { getPreferences, setPreferences, NOTIFICATION_TYPES } from '../notifications.js';
import { assertCurrentPassword } from '../auth/lockout.js';
import { clearRefreshCookie } from '../auth/cookies.js';
import { recordAudit } from '../audit.js';
import { invoicePenalty } from '../penaltyRecovery.js';
import { exportUserData, anonymizeUser, AccountDeletionBlocked } from '../gdpr.js';
import multer from 'multer';
import type { RequestHandler } from 'express';
import { requireRole } from '../middleware/authorize.js';
import { hostInfoSchema, hostInfoData, serializeHostInfo, serializeInsurance, currentInsurance } from '../hostCompliance.js';
import { EVIDENCE_MAX_BYTES, putEvidence, reencodeEvidence } from '../evidence.js';

const router = Router();

// GET /api/profiles/me/notifications — current user's notification preferences
router.get(
  '/me/notifications',
  authenticate,
  asyncHandler(async (req, res) => {
    res.json(await getPreferences(req.user!.id));
  }),
);

// PATCH /api/profiles/me/notifications — toggle one or more email preferences
//
// Le schéma est dérivé de `NOTIFICATION_TYPES` : énumérés à la main, les trois
// types d'origine ne suivaient pas l'ajout d'un quatrième, que `validateBody`
// retirait alors du corps — la préférence répondait 200 sans jamais s'appliquer.
const prefsSchema = z.object(
  Object.fromEntries(NOTIFICATION_TYPES.map((t) => [t, z.boolean().optional()])) as Record<
    (typeof NOTIFICATION_TYPES)[number],
    z.ZodOptional<z.ZodBoolean>
  >,
);

router.patch(
  '/me/notifications',
  authenticate,
  validateBody(prefsSchema),
  asyncHandler(async (req, res) => {
    res.json(await setPreferences(req.user!.id, req.body));
  }),
);

// GET /api/profiles/me/push-notifications — per-type push preferences (independent of email)
router.get(
  '/me/push-notifications',
  authenticate,
  asyncHandler(async (req, res) => {
    res.json(await getPreferences(req.user!.id, 'push'));
  }),
);

// PATCH /api/profiles/me/push-notifications — toggle one or more push preferences
router.patch(
  '/me/push-notifications',
  authenticate,
  validateBody(prefsSchema),
  asyncHandler(async (req, res) => {
    res.json(await setPreferences(req.user!.id, req.body, 'push'));
  }),
);

// GET /api/profiles/:id — self or admin (profiles are no longer world-readable)
router.get(
  '/:id',
  authenticate,
  asyncHandler(async (req, res) => {
    if (req.params.id !== req.user!.id && req.user!.role !== 'admin') {
      throw new ApiError(403, 'Accès refusé');
    }
    const profile = await prisma.profile.findUnique({ where: { id: req.params.id } });
    if (!profile) throw new ApiError(404, 'Profil introuvable');
    res.json(serializeProfile(profile));
  }),
);

// PATCH /api/profiles/me — update own profile
router.patch(
  '/me',
  authenticate,
  validateBody(
    z.object({
      full_name: z.string().trim().min(2).max(FULL_NAME_MAX).optional(),
      phone: z.string().max(30).optional().nullable(),
    }),
  ),
  asyncHandler(async (req, res) => {
    const data: Record<string, unknown> = {};
    if (req.body.full_name !== undefined) data.fullName = req.body.full_name;
    if (req.body.phone !== undefined) data.phone = req.body.phone;
    const profile = await prisma.profile.update({ where: { id: req.user!.id }, data });
    res.json(serializeProfile(profile));
  }),
);

// GET /api/profiles/me/export — GDPR right of access / portability (art. 15 & 20).
// Returns every record tied to the account as a downloadable JSON file; secrets
// (password hash, TOTP secret, tokens) are never included.
router.get(
  '/me/export',
  authenticate,
  asyncHandler(async (req, res) => {
    const data = await exportUserData(req.user!.id);
    if (!data) {
      throw new ApiError(404, 'Utilisateur introuvable');
    }
    res.setHeader('Content-Disposition', 'attachment; filename="mes-donnees-bikeconciergerie.json"');
    res.json(data);
  }),
);

// DELETE /api/profiles/me — GDPR right to erasure (art. 17).
// Requires the current password, refuses while reservations are still running, and
// anonymises rather than deletes so accounting records stay auditable.
router.delete(
  '/me',
  authenticate,
  validateBody(z.object({ password: z.string().min(1, 'Mot de passe requis') })),
  asyncHandler(async (req, res) => {
    const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
    if (!user) throw new ApiError(404, 'Utilisateur introuvable');
    // Lot U : 400 (comme le changement de mot de passe et la 2FA), jamais 401 — le client
    // prendrait un 401 pour un jeton expiré et rejouerait la requête, comptant deux échecs.
    await assertCurrentPassword(user, req.body.password, {
      context: 'account_delete',
      ip: req.ip,
      failure: new ApiError(400, 'Mot de passe incorrect'),
    });

    // Pénalité encore due (DECISIONS_JURIDIQUES § 7.2) : la fermeture du compte la rend
    // exigible (facturée) et l'effacement attend son paiement (RGPD art. 17.3.e).
    const duePenalties = await prisma.hostPenalty.findMany({
      where: { ownerId: user.id, status: 'pending' },
      select: { id: true },
    });
    if (duePenalties.length > 0) {
      for (const { id } of duePenalties) await invoicePenalty(id, new Date(), 'account_closure');
      throw new ApiError(
        409,
        "Une pénalité d'annulation reste due : elle vous a été facturée. Réglez-la (page Commissions) avant de fermer votre compte.",
      );
    }

    try {
      await anonymizeUser(user.id);
    } catch (err) {
      if (err instanceof AccountDeletionBlocked) {
        throw new ApiError(409, err.message);
      }
      throw err;
    }

    await recordAudit({
      actorId: user.id,
      action: 'user.delete',
      targetType: 'user',
      targetId: user.id,
      // Sans adresse IP : l'effacement vient de la retirer du journal (P1-15).
    });

    clearRefreshCookie(res);
    res.status(204).end();
  }),
);

// --- Lot AL (D3) : statut d'hôte et données DAC7 ---------------------------------------------

// GET /api/profiles/me/host-info — l'hôte relit sa déclaration (jamais publique).
router.get(
  '/me/host-info',
  authenticate,
  requireRole('owner', 'admin'),
  asyncHandler(async (req, res) => {
    const profile = await prisma.profile.findUnique({ where: { id: req.user!.id } });
    res.json(serializeHostInfo(profile));
  }),
);

// PUT /api/profiles/me/host-info — professionnel (raison sociale, SIRET, TVA) ou particulier
// (date de naissance, numéro fiscal) ; adresse dans les deux cas. Une fiche déjà approuvée le
// reste : la qualité affichée au cycliste suit la déclaration.
router.put(
  '/me/host-info',
  authenticate,
  requireRole('owner', 'admin'),
  validateBody(hostInfoSchema),
  asyncHandler(async (req, res) => {
    const input = req.body as z.infer<typeof hostInfoSchema>;
    const current = await prisma.profile.findUnique({ where: { id: req.user!.id } });
    if (input.host_status === 'individual' && !current?.fullName?.trim()) {
      throw new ApiError(400, 'Renseignez vos nom et prénom dans votre profil');
    }
    const profile = await prisma.profile.update({ where: { id: req.user!.id }, data: hostInfoData(input) });
    // Sans les données elles-mêmes : la qualité suffit à l'historique.
    await recordAudit({
      actorId: req.user!.id,
      action: 'host_info.update',
      targetType: 'user',
      targetId: req.user!.id,
      metadata: { host_status: input.host_status, from: current?.hostStatus ?? null },
      ip: req.ip,
    });
    res.json(serializeHostInfo(profile));
  }),
);

// --- Lot AL (D1) : attestation d'assurance -----------------------------------------------------

const INSURANCE_MIME = new Set(['image/jpeg', 'image/png', 'application/pdf']);
const insuranceUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: EVIDENCE_MAX_BYTES, files: 1, fields: 6 },
  fileFilter: (_req, file, cb) => {
    if (INSURANCE_MIME.has(file.mimetype)) return cb(null, true);
    cb(new ApiError(400, 'Attestation au format PDF, JPEG ou PNG attendue'));
  },
});
const insuranceFile: RequestHandler = (req, res, next) => {
  insuranceUpload.single('file')(req, res, (err: unknown) => {
    if (err instanceof multer.MulterError) {
      const message =
        err.code === 'LIMIT_FILE_SIZE'
          ? `Fichier trop volumineux (${EVIDENCE_MAX_BYTES / (1024 * 1024)} Mo au plus)`
          : 'Un seul fichier est accepté';
      return next(new ApiError(400, message));
    }
    next(err);
  });
};

const insuranceSchema = z.object({
  insurer: z.string().trim().min(2).max(120),
  policy_number: z.string().trim().min(3).max(60),
  valid_until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date attendue au format AAAA-MM-JJ'),
  // L'hôte atteste que la police couvre au moins les montants exigés (D1).
  attestation: z.preprocess((v) => v === true || v === 'true', z.literal(true, { error: 'Confirmez que la police couvre les montants exigés' })),
});

/** Un PDF est gardé tel quel après contrôle de sa signature ; une image est ré-encodée (sans EXIF). */
async function cleanInsuranceFile(file: Express.Multer.File): Promise<{ buffer: Buffer; mimetype: string }> {
  if (file.mimetype === 'application/pdf') {
    if (file.buffer.subarray(0, 5).toString('latin1') !== '%PDF-') throw new ApiError(400, 'Fichier PDF invalide');
    return { buffer: file.buffer, mimetype: 'application/pdf' };
  }
  return reencodeEvidence(file.buffer);
}

// GET /api/profiles/me/insurance — attestations déposées, la plus récente d'abord, et celle en vigueur.
router.get(
  '/me/insurance',
  authenticate,
  requireRole('owner', 'admin'),
  asyncHandler(async (req, res) => {
    const [certificates, current] = await Promise.all([
      prisma.insuranceCertificate.findMany({ where: { ownerId: req.user!.id }, orderBy: { createdAt: 'desc' }, take: 20 }),
      currentInsurance(req.user!.id),
    ]);
    res.json({ certificates: certificates.map((c) => serializeInsurance(c)), current_id: current?.id ?? null });
  }),
);

// POST /api/profiles/me/insurance — dépôt (multipart : `file`, assureur, n° de police, échéance,
// attestation des montants). Vérifiée ensuite par un admin ; le fichier n'a jamais d'URL.
router.post(
  '/me/insurance',
  authenticate,
  requireRole('owner', 'admin'),
  insuranceFile,
  validateBody(insuranceSchema),
  asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof insuranceSchema>;
    if (!req.file) throw new ApiError(400, "Joignez l'attestation (PDF, JPEG ou PNG)");
    const validUntil = new Date(`${body.valid_until}T00:00:00Z`);
    const today = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
    if (Number.isNaN(validUntil.getTime()) || validUntil < today) {
      throw new ApiError(400, "La date d'échéance est déjà passée");
    }
    const pending = await prisma.insuranceCertificate.count({ where: { ownerId: req.user!.id, status: 'pending' } });
    if (pending >= 3) throw new ApiError(409, 'Des attestations attendent déjà leur vérification');
    const clean = await cleanInsuranceFile(req.file);
    const fileKey = await putEvidence(clean.buffer, clean.mimetype);
    const created = await prisma.insuranceCertificate.create({
      data: { ownerId: req.user!.id, insurer: body.insurer, policyNumber: body.policy_number, validUntil, fileKey },
    });
    await recordAudit({
      actorId: req.user!.id,
      action: 'insurance.submit',
      targetType: 'insurance_certificate',
      targetId: created.id,
      metadata: { valid_until: body.valid_until },
      ip: req.ip,
    });
    res.status(201).json(serializeInsurance(created));
  }),
);

export default router;
