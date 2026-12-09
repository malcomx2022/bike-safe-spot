import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma.js';
import { ApiError, asyncHandler } from '../http.js';
import type { CommissionSetting } from '@prisma/client';
import { inForceCommission, scheduledCommission, noticeDeadline, notifyHostsOfTermsChange, HOST_NOTICE_DAYS } from '../hostTerms.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/authorize.js';
import { validateBody } from '../middleware/validate.js';
import { serializeCommissionSettings } from '../serializers.js';
import { recordAudit } from '../audit.js';

const router = Router();

/** Statut d'une version, lu au moment de la requête (le drapeau `is_active` peut retarder d'un passage). */
function versionStatus(v: CommissionSetting, inForceId: string | null, now: Date) {
  if (v.cancelledAt) return 'cancelled';
  if (v.effectiveFrom > now) return 'scheduled';
  return v.id === inForceId ? 'in_force' : 'superseded';
}

function serializeVersion(v: CommissionSetting | null, inForceId: string | null, now: Date) {
  if (!v) return null;
  const status = versionStatus(v, inForceId, now);
  return { ...serializeCommissionSettings(v), is_active: status === 'in_force', status };
}

// GET /api/commission-settings — version en vigueur (publique) et hausse programmée, s'il y en a
// une (Lot AL : annoncée aux hôtes 15 jours au moins avant sa prise d'effet).
router.get(
  '/',
  asyncHandler(async (_req, res) => {
    const now = new Date();
    const [current, scheduled] = await Promise.all([inForceCommission(now), scheduledCommission(now)]);
    const body = serializeVersion(current, current?.id ?? null, now);
    res.json(body ? { ...body, scheduled: serializeVersion(scheduled, current?.id ?? null, now) } : null);
  }),
);

// GET /api/commission-settings/history — admin: every commission rate version
router.get(
  '/history',
  authenticate,
  requireRole('admin'),
  asyncHandler(async (_req, res) => {
    const now = new Date();
    const [versions, current] = await Promise.all([
      prisma.commissionSetting.findMany({ orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }] }),
      inForceCommission(now),
    ]);
    res.json(versions.map((v) => serializeVersion(v, current?.id ?? null, now)));
  }),
);

// POST /api/commission-settings — admin creates a NEW version (versioned).
// Past commissions keep the rate/fee stored on their own row, so history is preserved.
// Lot AL (P2B art. 3) : une hausse du taux ou du forfait est programmée au plus tôt 15 jours plus
// tard (`effective_from`, facultatif, ne peut pas être plus proche) et annoncée par email aux
// hôtes ; une baisse ou un maintien s'applique tout de suite.
router.post(
  '/',
  authenticate,
  requireRole('admin'),
  validateBody(
    z.object({
      commission_rate: z.number().min(0).max(1),
      fixed_fee: z.number().min(0).default(0),
      // Obligatoire : l'historique des taux ne disait pas pourquoi ils avaient
      // changé, et chaque nouvelle version héritait en silence de la précédente.
      description: z.string().trim().min(3, 'Justifiez ce changement de taux').max(200),
      effective_from: z.string().datetime({ offset: true }).optional(),
    }),
  ),
  asyncHandler(async (req, res) => {
    const now = new Date();
    const previous = await inForceCommission(now);
    const rate = req.body.commission_rate as number;
    const fee = req.body.fixed_fee as number;
    const increase =
      previous !== null && (rate > Number(previous.commissionRate) || fee > Number(previous.fixedFee));
    const earliest = noticeDeadline(now);
    const requested = req.body.effective_from ? new Date(req.body.effective_from) : null;
    if (increase && requested && requested < earliest) {
      throw new ApiError(
        400,
        `Une hausse ne peut prendre effet qu'après un préavis de ${HOST_NOTICE_DAYS} jours (au plus tôt le ${earliest.toISOString().slice(0, 10)})`,
      );
    }
    const effectiveFrom = increase ? (requested ?? earliest) : now;

    const created = await prisma.$transaction(async (tx) => {
      if (!increase) {
        await tx.commissionSetting.updateMany({ where: { isActive: true }, data: { isActive: false } });
      }
      return tx.commissionSetting.create({
        data: {
          commissionRate: rate,
          fixedFee: fee,
          description: req.body.description,
          isActive: !increase,
          effectiveFrom,
        },
      });
    });

    // Ce taux fixe la part plateforme de toute réservation à venir : l'action la
    // plus structurante de l'administration ne laissait aucune trace.
    await recordAudit({
      actorId: req.user!.id,
      action: 'commission.rate_change',
      targetType: 'commission_settings',
      targetId: created.id,
      metadata: {
        from: previous
          ? { rate: Number(previous.commissionRate), fixed_fee: Number(previous.fixedFee) }
          : null,
        to: { rate: Number(created.commissionRate), fixed_fee: Number(created.fixedFee) },
        description: created.description,
        effective_from: effectiveFrom.toISOString(),
        scheduled: increase,
      },
      ip: req.ip,
    });
    let hostsNotified = 0;
    if (increase) {
      hostsNotified = await notifyHostsOfTermsChange({
        change: `la commission de la plateforme passe à ${Math.round(rate * 10000) / 100} %${fee > 0 ? ` et ${fee.toFixed(2)} € par réservation` : ''}`,
        effectiveFrom,
      });
    }
    res.status(201).json({
      ...serializeVersion(created, increase ? (previous?.id ?? null) : created.id, now),
      hosts_notified: hostsNotified,
    });
  }),
);

// POST /api/commission-settings/:id/cancel — annule une hausse programmée, avant sa prise d'effet.
router.post(
  '/:id/cancel',
  authenticate,
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const now = new Date();
    const cancelled = await prisma.commissionSetting.updateMany({
      where: { id: req.params.id, cancelledAt: null, effectiveFrom: { gt: now } },
      data: { cancelledAt: now, isActive: false },
    });
    if (cancelled.count === 0) throw new ApiError(409, 'Seule une hausse programmée, pas encore en vigueur, peut être annulée');
    await recordAudit({
      actorId: req.user!.id,
      action: 'commission.schedule_cancel',
      targetType: 'commission_settings',
      targetId: req.params.id,
      ip: req.ip,
    });
    const [version, current] = await Promise.all([
      prisma.commissionSetting.findUniqueOrThrow({ where: { id: req.params.id } }),
      inForceCommission(now),
    ]);
    res.json(serializeVersion(version, current?.id ?? null, now));
  }),
);

export default router;
