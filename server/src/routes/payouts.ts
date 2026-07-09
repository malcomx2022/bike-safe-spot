import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma.js';
import { ApiError, asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/authorize.js';
import { validateBody } from '../middleware/validate.js';
import { serializePayout } from '../serializers.js';
import { runPayouts, processPayout, cancelPayout } from '../payouts.js';

const router = Router();

const payoutInclude = {
  owner: { include: { profile: true } },
  commissions: { include: { reservation: { include: { concierge: true } } } },
} as const;

// GET /api/payouts?scope=owner|admin&status= — list payout batches
router.get(
  '/',
  authenticate,
  asyncHandler(async (req, res) => {
    const scope = typeof req.query.scope === 'string' ? req.query.scope : 'owner';
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    let where: Record<string, unknown> = {};
    if (scope === 'admin') {
      if (req.user!.role !== 'admin') throw new ApiError(403, 'Accès refusé');
      if (status) where.status = status;
    } else {
      where = { ownerId: req.user!.id, ...(status ? { status } : {}) };
    }
    const payouts = await prisma.payout.findMany({
      where,
      include: { owner: { include: { profile: true } } },
      orderBy: { createdAt: 'desc' },
    });
    res.json(payouts.map(serializePayout));
  }),
);

// GET /api/payouts/:id — owner(own)/admin, with the included commissions
router.get(
  '/:id',
  authenticate,
  asyncHandler(async (req, res) => {
    const payout = await prisma.payout.findUnique({ where: { id: req.params.id }, include: payoutInclude });
    if (!payout) throw new ApiError(404, 'Reversement introuvable');
    if (payout.ownerId !== req.user!.id && req.user!.role !== 'admin') {
      throw new ApiError(403, 'Accès refusé');
    }
    res.json(serializePayout(payout));
  }),
);

// POST /api/payouts/run — admin generates payout batches for the due commissions.
// Optional { period_start, period_end, auto_process } to bound the period and
// immediately attempt disbursement of the created batches.
router.post(
  '/run',
  authenticate,
  requireRole('admin'),
  validateBody(
    z.object({
      period_start: z.string().datetime().optional(),
      period_end: z.string().datetime().optional(),
      auto_process: z.boolean().optional(),
    }),
  ),
  asyncHandler(async (req, res) => {
    const created = await runPayouts({
      periodStart: req.body.period_start ? new Date(req.body.period_start) : undefined,
      periodEnd: req.body.period_end ? new Date(req.body.period_end) : undefined,
    });

    let payouts = created;
    if (req.body.auto_process) {
      payouts = await Promise.all(created.map((p) => processPayout(p.id)));
    }

    const ids = payouts.map((p) => p.id);
    const full = await prisma.payout.findMany({
      where: { id: { in: ids } },
      include: { owner: { include: { profile: true } } },
      orderBy: { createdAt: 'desc' },
    });
    res.status(201).json({ created: full.length, payouts: full.map(serializePayout) });
  }),
);

// POST /api/payouts/:id/process — admin attempts disbursement (pending -> paid|failed)
router.post(
  '/:id/process',
  authenticate,
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const result = await processPayout(req.params.id);
    if (result?.notFound) throw new ApiError(404, 'Reversement introuvable');
    if (result?.invalid) {
      throw new ApiError(400, `Un reversement « ${result.status} » ne peut pas être traité`);
    }
    res.json(serializePayout(result));
  }),
);

// POST /api/payouts/:id/retry — admin retries a failed payout (alias of process)
router.post(
  '/:id/retry',
  authenticate,
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const existing = await prisma.payout.findUnique({ where: { id: req.params.id } });
    if (!existing) throw new ApiError(404, 'Reversement introuvable');
    if (existing.status !== 'failed') {
      throw new ApiError(400, 'Seul un reversement en échec peut être relancé');
    }
    const result = await processPayout(req.params.id);
    res.json(serializePayout(result));
  }),
);

// POST /api/payouts/:id/cancel — admin cancels a pending/failed payout (releases commissions)
router.post(
  '/:id/cancel',
  authenticate,
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const result = await cancelPayout(req.params.id);
    if (result?.notFound) throw new ApiError(404, 'Reversement introuvable');
    if (result?.invalid) {
      throw new ApiError(400, `Un reversement « ${result.status} » ne peut pas être annulé`);
    }
    res.json(serializePayout(result));
  }),
);

export default router;
