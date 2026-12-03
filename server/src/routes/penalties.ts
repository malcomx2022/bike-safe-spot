import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma.js';
import { ApiError, asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/authorize.js';
import { validateBody } from '../middleware/validate.js';
import { serializeHostPenalty } from '../serializers.js';
import { waivePenalty } from '../penalties.js';
import { recordAudit } from '../audit.js';

const router = Router();

const penaltyInclude = {
  payout: { select: { reference: true } },
  reservation: { select: { startDate: true, totalAmount: true, concierge: { select: { name: true } } } },
  owner: { include: { profile: true } },
} as const;

// GET /api/penalties?scope=owner|admin&status= — pénalités d'annulation : les siennes
// pour un hôte, toutes pour un admin.
router.get(
  '/',
  authenticate,
  requireRole('owner', 'admin'),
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
    const penalties = await prisma.hostPenalty.findMany({
      where,
      include: penaltyInclude,
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    res.json(penalties.map(serializeHostPenalty));
  }),
);

const waiveSchema = z.object({ reason: z.string().trim().min(3).max(500) });

// POST /api/penalties/:id/waive — admin : remise d'une pénalité encore due (force
// majeure, erreur). Un lot non versé qui la compensait est recalculé.
router.post(
  '/:id/waive',
  authenticate,
  requireRole('admin'),
  validateBody(waiveSchema),
  asyncHandler(async (req, res) => {
    const { reason } = req.body as z.infer<typeof waiveSchema>;
    const waived = await prisma.$transaction((tx) =>
      waivePenalty(tx, req.params.id, { adminId: req.user!.id, reason }),
    );
    await recordAudit({
      actorId: req.user!.id,
      action: 'penalty.waive',
      targetType: 'host_penalty',
      targetId: waived.id,
      metadata: { reason, amount: Number(waived.amount), owner_id: waived.ownerId, reservation_id: waived.reservationId },
      ip: req.ip,
    });
    const full = await prisma.hostPenalty.findUniqueOrThrow({ where: { id: waived.id }, include: penaltyInclude });
    res.json(serializeHostPenalty(full));
  }),
);

export default router;
