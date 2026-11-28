import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import { prisma } from '../prisma.js';
import { asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/authorize.js';
import { validateBody } from '../middleware/validate.js';
import { recordAudit } from '../audit.js';
import { getSettings, settingsSchema, type PlatformSettings } from '../platformSettings.js';

const router = Router();

// GET /api/config — réglages publics (flags, tarifs proposés). Aucun secret.
router.get(
  '/',
  asyncHandler(async (_req, res) => {
    res.json(await getSettings());
  }),
);

// PATCH /api/config — admin : modifie un ou plusieurs réglages, tracé au journal d'audit.
router.patch(
  '/',
  authenticate,
  requireRole('admin'),
  validateBody(
    settingsSchema
      .partial()
      .strict()
      .refine((changes) => Object.keys(changes).length > 0, 'Aucun réglage à modifier'),
  ),
  asyncHandler(async (req, res) => {
    const changes = req.body as Partial<PlatformSettings>;
    const keys = Object.keys(changes) as (keyof PlatformSettings)[];
    const before = await getSettings();

    await prisma.$transaction(async (tx) => {
      for (const key of keys) {
        const value = changes[key] as Prisma.InputJsonValue;
        await tx.platformSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
      }
      await recordAudit(
        {
          actorId: req.user!.id,
          action: 'settings.update',
          targetType: 'platform_settings',
          metadata: {
            from: Object.fromEntries(keys.map((k) => [k, before[k]])),
            to: changes,
          },
          ip: req.ip,
        },
        tx,
      );
    });

    res.json(await getSettings());
  }),
);

export default router;
