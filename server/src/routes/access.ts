import { Router } from 'express';
import { z } from 'zod';
import { ApiError, asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { validateBody } from '../middleware/validate.js';
import { recordAudit } from '../audit.js';
import { issueCredential, offlineBundle, setAccessRevoked, verifyAccess } from '../access.js';

/** Accès aux sites par pass, en ligne et hors ligne (lot C2). Logique dans `access.ts`. */
const router = Router();

const uuidParam = (value: string, label: string) => {
  if (!z.string().uuid().safeParse(value).success) throw new ApiError(404, `${label} introuvable`);
  return value;
};

// GET /api/access/passes/:passId/credential — le cycliste récupère son QR signé et son secret PIN.
router.get(
  '/passes/:passId/credential',
  authenticate,
  asyncHandler(async (req, res) => {
    res.json(await issueCredential(req.user!.id, uuidParam(req.params.passId, 'Pass')));
  }),
);

const verifySchema = z
  .object({
    site_id: z.string().uuid(),
    qr: z.string().trim().min(1).max(600).optional(),
    pin: z.string().trim().regex(/^\d{6}$/, 'Le code PIN doit contenir 6 chiffres').optional(),
    occurred_at: z.string().datetime().optional(),
  })
  .refine((b) => Boolean(b.qr) !== Boolean(b.pin), { message: 'Fournissez un QR code ou un PIN' });

// POST /api/access/verify — le personnel du site contrôle une entrée (ou resynchronise une
// entrée acceptée hors ligne avec `occurred_at`).
router.post(
  '/verify',
  authenticate,
  validateBody(verifySchema),
  asyncHandler(async (req, res) => {
    const { site_id, qr, pin, occurred_at } = req.body as z.infer<typeof verifySchema>;
    try {
      const entry = await verifyAccess(
        { siteId: site_id, qr, pin, occurredAt: occurred_at ? new Date(occurred_at) : undefined },
        req.user!,
      );
      res.json({
        granted: true,
        entry_id: entry.id,
        pass_id: entry.passId,
        method: entry.method,
        offline: entry.offline,
        occurred_at: entry.occurredAt,
        pass_ends_at: entry.pass.endsAt,
      });
    } catch (err) {
      // Une entrée déjà laissée passer hors ligne puis refusée par le serveur est une anomalie.
      if (occurred_at && err instanceof ApiError && err.status !== 403 && err.status !== 404) {
        await recordAudit({
          actorId: req.user!.id,
          action: 'access.offline_rejected',
          targetType: 'concierge',
          targetId: site_id,
          metadata: { reason: err.message, method: qr ? 'qr' : 'pin', occurred_at },
          ip: req.ip,
        });
      }
      throw err;
    }
  }),
);

// GET /api/access/sites/:siteId/offline — paquet hors ligne de l'appareil de contrôle.
router.get(
  '/sites/:siteId/offline',
  authenticate,
  asyncHandler(async (req, res) => {
    res.json(await offlineBundle(uuidParam(req.params.siteId, 'Site'), req.user!));
  }),
);

// POST /api/access/passes/:passId/revoke | /restore — coupure (ou rétablissement) sur incident.
for (const [path, revoked] of [['revoke', true], ['restore', false]] as const) {
  router.post(
    `/passes/:passId/${path}`,
    authenticate,
    validateBody(z.object({ reason: z.string().trim().min(3).max(500) })),
    asyncHandler(async (req, res) => {
      const pass = await setAccessRevoked(uuidParam(req.params.passId, 'Pass'), revoked, req.user!);
      await recordAudit({
        actorId: req.user!.id,
        action: revoked ? 'access.revoke' : 'access.restore',
        targetType: 'pass',
        targetId: pass.id,
        metadata: { reason: req.body.reason, concierge_id: pass.conciergeId },
        ip: req.ip,
      });
      res.json({ pass_id: pass.id, access_revoked_at: pass.accessRevokedAt });
    }),
  );
}

export default router;
