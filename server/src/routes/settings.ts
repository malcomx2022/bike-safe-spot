import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma.js';
import { ApiError, asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/authorize.js';
import { validateBody } from '../middleware/validate.js';
import { serializeCommissionSettings } from '../serializers.js';

const router = Router();

// GET /api/commission-settings — active commission settings (public, as before)
router.get(
  '/',
  asyncHandler(async (_req, res) => {
    const settings = await prisma.commissionSetting.findFirst({ where: { isActive: true } });
    res.json(serializeCommissionSettings(settings));
  }),
);

// PATCH /api/commission-settings/:id — admin updates the rate/description
router.patch(
  '/:id',
  authenticate,
  requireRole('admin'),
  validateBody(
    z.object({
      commission_rate: z.number().min(0).max(1),
      description: z.string().optional().nullable(),
    }),
  ),
  asyncHandler(async (req, res) => {
    const settings = await prisma.commissionSetting.update({
      where: { id: req.params.id },
      data: {
        commissionRate: req.body.commission_rate,
        ...(req.body.description !== undefined ? { description: req.body.description } : {}),
      },
    });
    res.json(serializeCommissionSettings(settings));
  }),
);

export default router;
