import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma.js';
import { ApiError, asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/authorize.js';
import { validateBody } from '../middleware/validate.js';
import { serializeCommission, serializeCommissionSettings } from '../serializers.js';
import { toCsv } from '../csv.js';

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

// GET /api/commissions/export.csv?scope=owner|admin&status= — accounting ledger export
router.get(
  '/export.csv',
  authenticate,
  asyncHandler(async (req, res) => {
    const scope = typeof req.query.scope === 'string' ? req.query.scope : 'owner';
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const where: Record<string, unknown> = {};
    if (scope === 'admin') {
      if (req.user!.role !== 'admin') throw new ApiError(403, 'Accès refusé');
    } else {
      where.ownerId = req.user!.id;
    }
    if (status) where.status = status;

    const commissions = await prisma.commission.findMany({
      where,
      include: { reservation: { include: { concierge: true } }, owner: { include: { profile: true } }, payout: true },
      orderBy: { createdAt: 'desc' },
    });

    const csv = toCsv(commissions, [
      { key: 'reservation_id', header: 'Réservation', value: (c) => c.reservationId },
      { key: 'concierge', header: 'Conciergerie', value: (c) => c.reservation?.concierge?.name ?? '' },
      { key: 'owner_email', header: 'Propriétaire (email)', value: (c) => c.owner?.profile?.email ?? '' },
      { key: 'gross', header: 'Montant réservation', value: (c) => Number(c.reservation?.totalAmount ?? 0).toFixed(2) },
      { key: 'commission', header: 'Commission', value: (c) => Number(c.commissionAmount).toFixed(2) },
      { key: 'net', header: 'Net propriétaire', value: (c) => Number(c.ownerPayoutAmount).toFixed(2) },
      { key: 'rate', header: 'Taux', value: (c) => Number(c.commissionRate) },
      { key: 'fixed_fee', header: 'Frais fixe', value: (c) => Number(c.fixedFee).toFixed(2) },
      { key: 'status', header: 'Statut', value: (c) => c.status },
      { key: 'payout_ref', header: 'Lot de reversement', value: (c) => c.payout?.reference ?? '' },
      { key: 'created_at', header: 'Créée le', value: (c) => c.createdAt.toISOString() },
      { key: 'paid_at', header: 'Payée le', value: (c) => (c.paidAt ? c.paidAt.toISOString() : '') },
    ]);

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="commissions.csv"');
    res.send(csv);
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
