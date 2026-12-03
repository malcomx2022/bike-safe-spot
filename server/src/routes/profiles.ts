import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma.js';
import { ApiError, asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/authorize.js';
import { validateBody } from '../middleware/validate.js';
import { serializeProfile } from '../serializers.js';
import { getPreferences, setPreferences, NOTIFICATION_TYPES } from '../notifications.js';
import { verifyPassword } from '../auth/password.js';
import { clearRefreshCookie } from '../auth/cookies.js';
import { recordAudit } from '../audit.js';
import { exportUserData, anonymizeUser, AccountDeletionBlocked } from '../gdpr.js';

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
      full_name: z.string().min(2).optional(),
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
    if (!user || !(await verifyPassword(req.body.password, user.passwordHash))) {
      throw new ApiError(401, 'Mot de passe incorrect');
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

export default router;
