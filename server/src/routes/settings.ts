import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma.js';
import { asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/authorize.js';
import { validateBody } from '../middleware/validate.js';
import { serializeCommissionSettings } from '../serializers.js';
import { recordAudit } from '../audit.js';

const router = Router();

// GET /api/commission-settings — active commission settings (public, as before)
router.get(
  '/',
  asyncHandler(async (_req, res) => {
    const settings = await prisma.commissionSetting.findFirst({
      where: { isActive: true },
      orderBy: { createdAt: 'desc' },
    });
    res.json(serializeCommissionSettings(settings));
  }),
);

// GET /api/commission-settings/history — admin: every commission rate version
router.get(
  '/history',
  authenticate,
  requireRole('admin'),
  asyncHandler(async (_req, res) => {
    const versions = await prisma.commissionSetting.findMany({ orderBy: { createdAt: 'desc' } });
    res.json(versions.map(serializeCommissionSettings));
  }),
);

// POST /api/commission-settings — admin creates a NEW active version (versioned).
// Past commissions keep the rate/fee stored on their own row, so history is preserved.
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
    }),
  ),
  asyncHandler(async (req, res) => {
    const previous = await prisma.commissionSetting.findFirst({
      where: { isActive: true },
      orderBy: { createdAt: 'desc' },
    });

    const created = await prisma.$transaction(async (tx) => {
      await tx.commissionSetting.updateMany({ where: { isActive: true }, data: { isActive: false } });
      return tx.commissionSetting.create({
        data: {
          commissionRate: req.body.commission_rate,
          fixedFee: req.body.fixed_fee,
          description: req.body.description,
          isActive: true,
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
      },
      ip: req.ip,
    });
    res.status(201).json(serializeCommissionSettings(created));
  }),
);

export default router;
