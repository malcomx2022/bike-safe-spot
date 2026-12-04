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
import { env } from '../env.js';
import { getStripe } from '../stripe.js';
import { preparePenaltyPayment, settlePenaltyPayment } from '../penaltyRecovery.js';

const router = Router();

const penaltyInclude = {
  payout: { select: { reference: true } },
  offsets: { orderBy: { createdAt: 'asc' }, select: { amount: true, createdAt: true, payout: { select: { reference: true } } } },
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

// POST /api/penalties/:id/waive — admin : remise de ce qui reste dû d'une pénalité (force
// majeure, erreur). Les parts déjà compensées restent acquises ; un lot non versé qui la
// compensait est recalculé.
router.post(
  '/:id/waive',
  authenticate,
  requireRole('admin'),
  validateBody(waiveSchema),
  asyncHandler(async (req, res) => {
    const { reason } = req.body as z.infer<typeof waiveSchema>;
    // Un paiement direct ouvert est annulé avant la remise ; abouti ou en cours, il l'emporte.
    const current = await prisma.hostPenalty.findUnique({ where: { id: req.params.id }, select: { paymentIntentId: true } });
    const stripe = getStripe();
    if (stripe && current?.paymentIntentId) {
      const intent = await stripe.paymentIntents.retrieve(current.paymentIntentId);
      if (intent.status === 'succeeded' || intent.status === 'processing') {
        throw new ApiError(409, 'Le paiement de cette pénalité est en cours ou abouti');
      }
      if (intent.status !== 'canceled') await stripe.paymentIntents.cancel(intent.id);
    }
    const waived = await prisma.$transaction((tx) =>
      waivePenalty(tx, req.params.id, { adminId: req.user!.id, reason }),
    );
    const full = await prisma.hostPenalty.findUniqueOrThrow({ where: { id: waived.id }, include: penaltyInclude });
    const serialized = serializeHostPenalty(full);
    await recordAudit({
      actorId: req.user!.id,
      action: 'penalty.waive',
      targetType: 'host_penalty',
      targetId: waived.id,
      metadata: {
        reason,
        amount: Number(waived.amount),
        // Seul ce qui restait à recouvrer est remis : les parts déjà compensées restent acquises.
        waived_amount: Math.round((Number(waived.amount) - serialized.recovered_amount) * 100) / 100,
        owner_id: waived.ownerId,
        reservation_id: waived.reservationId,
      },
      ip: req.ip,
    });
    res.json(serialized);
  }),
);

// POST /api/penalties/:id/payment/intent — l'hôte règle en ligne le reste dû d'une pénalité
// (facturée ou non). Elle sort du lot non versé qui la compensait : jamais payée deux fois.
router.post(
  '/:id/payment/intent',
  authenticate,
  requireRole('owner'),
  asyncHandler(async (req, res) => {
    const { penalty, remaining } = await preparePenaltyPayment(req.params.id, req.user!.id);
    const stripe = getStripe();
    if (!stripe) return res.json({ mock: true, amount: Number(remaining) });
    const amount = Math.round(Number(remaining) * 100);
    if (penalty.paymentIntentId) {
      const existing = await stripe.paymentIntents.retrieve(penalty.paymentIntentId);
      if (existing.status !== 'canceled' && existing.status !== 'succeeded' && existing.amount === amount) {
        return res.json({ mock: false, client_secret: existing.client_secret, publishable_key: env.stripePublishableKey, amount: Number(remaining) });
      }
      if (existing.status === 'succeeded') {
        await settlePenaltyPayment(penalty.id);
        throw new ApiError(409, 'Cette pénalité est déjà réglée');
      }
      if (existing.status !== 'canceled') await stripe.paymentIntents.cancel(existing.id);
    }
    const intent = await stripe.paymentIntents.create(
      {
        amount,
        currency: env.stripeCurrency,
        metadata: { penaltyId: penalty.id, ownerId: penalty.ownerId, kind: 'penalty' },
        automatic_payment_methods: { enabled: true },
      },
      { idempotencyKey: `penalty_${penalty.id}_${amount}_${penalty.paymentIntentId ?? 'first'}` },
    );
    await prisma.hostPenalty.update({ where: { id: penalty.id }, data: { paymentIntentId: intent.id } });
    res.json({ mock: false, client_secret: intent.client_secret, publishable_key: env.stripePublishableKey, amount: Number(remaining) });
  }),
);

// POST /api/penalties/:id/payment/confirm — vérifie le paiement (Stripe, ou d'emblée en mock)
// et solde la pénalité. Idempotent.
router.post(
  '/:id/payment/confirm',
  authenticate,
  requireRole('owner'),
  asyncHandler(async (req, res) => {
    const penalty = await prisma.hostPenalty.findUnique({ where: { id: req.params.id } });
    if (!penalty || penalty.ownerId !== req.user!.id) throw new ApiError(404, 'Pénalité introuvable');
    if (penalty.status === 'pending') {
      const stripe = getStripe();
      if (stripe) {
        if (!penalty.paymentIntentId) throw new ApiError(400, 'Aucun paiement en cours pour cette pénalité');
        const intent = await stripe.paymentIntents.retrieve(penalty.paymentIntentId);
        if (intent.status !== 'succeeded') throw new ApiError(402, "Le paiement n'est pas confirmé");
      } else {
        await preparePenaltyPayment(penalty.id, req.user!.id);
      }
    }
    await settlePenaltyPayment(penalty.id);
    const full = await prisma.hostPenalty.findUniqueOrThrow({ where: { id: penalty.id }, include: penaltyInclude });
    res.json(serializeHostPenalty(full));
  }),
);

export default router;
