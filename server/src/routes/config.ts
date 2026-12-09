import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import { prisma } from '../prisma.js';
import { ApiError, asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/authorize.js';
import { validateBody } from '../middleware/validate.js';
import { recordAudit } from '../audit.js';
import {
  getSettings,
  getScheduledPenalty,
  settingsSchema,
  PENALTY_KEYS,
  SCHEDULED_PENALTY_KEY,
  type PlatformSettings,
} from '../platformSettings.js';
import { noticeDeadline, notifyHostsOfTermsChange } from '../hostTerms.js';

/** Réglages publics et, s'il y en a une, la hausse du barème de pénalité annoncée aux hôtes. */
async function publicConfig(now: Date = new Date()) {
  const [settings, scheduled] = await Promise.all([getSettings(now), getScheduledPenalty()]);
  return {
    ...settings,
    host_cancel_penalty_scheduled: scheduled && new Date(scheduled.effective_from) > now ? scheduled : null,
  };
}

const router = Router();

// GET /api/config — réglages publics (flags, tarifs proposés). Aucun secret.
router.get(
  '/',
  asyncHandler(async (_req, res) => {
    res.json(await publicConfig());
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
    const now = new Date();
    const changes = { ...(req.body as Partial<PlatformSettings>) };
    const before = await getSettings(now);

    // Lot AL (P2B art. 3) : une hausse du barème de pénalité (taux, minimum ou plafond) ne
    // s'applique qu'après 15 jours de préavis annoncé aux hôtes ; une baisse, tout de suite.
    const penaltyTouched = PENALTY_KEYS.some((k) => changes[k] !== undefined);
    let scheduled: { values: Record<(typeof PENALTY_KEYS)[number], number>; effectiveFrom: Date } | null = null;
    if (penaltyTouched) {
      const next = Object.fromEntries(PENALTY_KEYS.map((k) => [k, changes[k] ?? before[k]])) as Record<
        (typeof PENALTY_KEYS)[number],
        number
      >;
      if (PENALTY_KEYS.some((k) => next[k] > before[k])) {
        scheduled = { values: next, effectiveFrom: noticeDeadline(now) };
        for (const k of PENALTY_KEYS) delete changes[k];
      }
    }
    const keys = Object.keys(changes) as (keyof PlatformSettings)[];
    if (keys.length === 0 && !scheduled) throw new ApiError(400, 'Aucun réglage à modifier');

    await prisma.$transaction(async (tx) => {
      for (const key of keys) {
        const value = changes[key] as Prisma.InputJsonValue;
        await tx.platformSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
      }
      if (scheduled) {
        const value = { ...scheduled.values, effective_from: scheduled.effectiveFrom.toISOString() };
        await tx.platformSetting.upsert({
          where: { key: SCHEDULED_PENALTY_KEY },
          create: { key: SCHEDULED_PENALTY_KEY, value },
          update: { value },
        });
      }
      await recordAudit(
        {
          actorId: req.user!.id,
          action: 'settings.update',
          targetType: 'platform_settings',
          metadata: {
            from: Object.fromEntries([...keys, ...(scheduled ? PENALTY_KEYS : [])].map((k) => [k, before[k]])),
            to: { ...changes, ...(scheduled ? scheduled.values : {}) },
            ...(scheduled ? { effective_from: scheduled.effectiveFrom.toISOString(), scheduled: true } : {}),
          },
          ip: req.ip,
        },
        tx,
      );
    });

    if (scheduled) {
      const v = scheduled.values;
      await notifyHostsOfTermsChange({
        change: `la pénalité d'annulation par l'hôte devient ${Math.round(v.host_cancel_penalty_rate * 10000) / 100} % du montant payé, entre ${v.host_cancel_penalty_min.toFixed(2)} € et ${v.host_cancel_penalty_max.toFixed(2)} €`,
        effectiveFrom: scheduled.effectiveFrom,
      });
    }
    res.json(await publicConfig(now));
  }),
);

// DELETE /api/config/host-penalty-schedule — admin : retire une hausse du barème encore à venir.
router.delete(
  '/host-penalty-schedule',
  authenticate,
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const scheduled = await getScheduledPenalty();
    if (!scheduled || new Date(scheduled.effective_from) <= new Date()) {
      throw new ApiError(409, 'Aucune hausse du barème en attente');
    }
    await prisma.platformSetting.deleteMany({ where: { key: SCHEDULED_PENALTY_KEY } });
    await recordAudit({
      actorId: req.user!.id,
      action: 'host_penalty.schedule_cancel',
      targetType: 'platform_settings',
      metadata: { cancelled: scheduled },
      ip: req.ip,
    });
    res.json(await publicConfig());
  }),
);

export default router;
