import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma.js';
import { ApiError, asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/authorize.js';
import { validateBody } from '../middleware/validate.js';
import { serializeCommission, serializeCommissionSettings } from '../serializers.js';

const router = Router();

// GET /api/commissions?scope=owner|admin
router.get(
  '/',
  authenticate,
  asyncHandler(async (req, res) => {
    const scope = typeof req.query.scope === 'string' ? req.query.scope : 'owner';
    let where = {};
    if (scope === 'admin') {
      if (req.user!.role !== 'admin') throw new ApiError(403, 'Accès refusé');
    } else {
      where = { ownerId: req.user!.id };
    }
    const commissions = await prisma.commission.findMany({
      where,
      include: { reservation: { include: { concierge: true } } },
      orderBy: { createdAt: 'desc' },
    });
    res.json(commissions.map(serializeCommission));
  }),
);

// POST /api/commissions/:id/pay — admin marks a single commission as paid
router.post(
  '/:id/pay',
  authenticate,
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const existing = await prisma.commission.findUnique({ where: { id: req.params.id } });
    if (!existing) throw new ApiError(404, 'Commission introuvable');
    if (existing.status === 'refunded') {
      throw new ApiError(400, 'Une commission remboursée ne peut pas être payée');
    }
    const commission = await prisma.commission.update({
      where: { id: req.params.id },
      data: { status: 'paid', paidAt: new Date() },
    });
    res.json(serializeCommission(commission));
  }),
);

// POST /api/commissions/pay — admin marks several commissions as paid (grouped payout)
router.post(
  '/pay',
  authenticate,
  requireRole('admin'),
  validateBody(z.object({ ids: z.array(z.string().uuid()).min(1) })),
  asyncHandler(async (req, res) => {
    const result = await prisma.commission.updateMany({
      where: { id: { in: req.body.ids }, status: 'pending' },
      data: { status: 'paid', paidAt: new Date() },
    });
    res.json({ updated: result.count });
  }),
);

export default router;
