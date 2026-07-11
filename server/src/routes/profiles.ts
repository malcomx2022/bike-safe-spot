import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma.js';
import { ApiError, asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/authorize.js';
import { validateBody } from '../middleware/validate.js';
import { serializeProfile } from '../serializers.js';
import { getPreferences, setPreferences } from '../notifications.js';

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
const prefsSchema = z.object({
  reservation_reminder: z.boolean().optional(),
  new_reservation: z.boolean().optional(),
  payment_receipt: z.boolean().optional(),
});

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

export default router;
