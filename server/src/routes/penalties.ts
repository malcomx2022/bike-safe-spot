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

export const PENALTIES_PAGE_DEFAULT = 50;
export const PENALTIES_PAGE_MAX = 200;

const intParam = (v: unknown, fallback: number, max: number) => {
  const n = typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : fallback;
  return Math.min(n, max);
};

const round2 = (n: number) => Math.round(n * 100) / 100;

// GET /api/penalties?scope=owner|admin&status=&limit=&offset= — pénalités d'annulation : les
// siennes pour un hôte, toutes pour un admin. Lot H : paginée, `{ penalties, total, limit,
// offset, due_total }` ; `due_total` (reste à recouvrer de toutes les pénalités `pending` du
// périmètre, filtre de statut ignoré) est calculé en base, jamais sommé sur la page reçue.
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
    const scopeWhere = { ...where };
    if (status) where.status = status;
    const limit = Math.max(1, intParam(req.query.limit, PENALTIES_PAGE_DEFAULT, PENALTIES_PAGE_MAX));
    const offset = intParam(req.query.offset, 0, Number.MAX_SAFE_INTEGER);
    const pendingWhere = { ...scopeWhere, status: 'pending' };
    const [penalties, total, pendingSum, recoveredSum] = await Promise.all([
      prisma.hostPenalty.findMany({
        where,
        include: penaltyInclude,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take: limit,
        skip: offset,
      }),
      prisma.hostPenalty.count({ where }),
      prisma.hostPenalty.aggregate({ where: pendingWhere, _sum: { amount: true } }),
      // Parts déjà compensées des pénalités encore dues : le reste dû est montant − parts.
      prisma.hostPenaltyOffset.aggregate({ where: { penalty: pendingWhere }, _sum: { amount: true } }),
    ]);
    const dueTotal = Number(pendingSum._sum.amount ?? 0) - Number(recoveredSum._sum.amount ?? 0);
    res.json({
      penalties: penalties.map(serializeHostPenalty),
      total,
      limit,
      offset,
      due_total: round2(Math.max(0, dueTotal)),
    });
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
    const stripe = getStripe();
    // Lot M : le paiement est ouvert (et marqué sur la pénalité) dans la transaction qui la
    // sort de son lot, sous verrou : aucun lot ne la compense plus avant son règlement.
    const { remaining, opened } = await preparePenaltyPayment(req.params.id, req.user!.id, async (tx, penalty, due) => {
      if (!stripe) return { mock: true as const };
      const amount = Math.round(Number(due) * 100);
      if (penalty.paymentIntentId) {
        const existing = await stripe.paymentIntents.retrieve(penalty.paymentIntentId);
        if (existing.status !== 'canceled' && existing.status !== 'succeeded' && existing.amount === amount) {
          return { mock: false as const, client_secret: existing.client_secret };
        }
        if (existing.status === 'succeeded') return { alreadyPaid: true as const, received: existing.amount_received };
        if (existing.status !== 'canceled') await stripe.paymentIntents.cancel(existing.id);
      }
      const intent = await stripe.paymentIntents.create(
        {
          amount,
          currency: env.stripeCurrency,
          metadata: { penaltyId: penalty.id, ownerId: penalty.ownerId, kind: 'penalty' },
          automatic_payment_methods: { enabled: true },
        },
        {
          // Lot T : après la libération d'un paiement abandonné (marque retirée, date gardée),
          // la date du précédent distingue le nouveau paiement du tout premier.
          idempotencyKey: `penalty_${penalty.id}_${amount}_${
            penalty.paymentIntentId ?? (penalty.paymentStartedAt ? `after_${penalty.paymentStartedAt.getTime()}` : 'first')
          }`,
        },
      );
      await tx.hostPenalty.update({ where: { id: penalty.id }, data: { paymentIntentId: intent.id, paymentStartedAt: new Date() } });
      return { mock: false as const, client_secret: intent.client_secret };
    });
    if (opened && 'alreadyPaid' in opened) {
      await settlePenaltyPayment(req.params.id, {
        amountReceived: opened.received != null ? opened.received / 100 : undefined,
      });
      throw new ApiError(409, 'Cette pénalité est déjà réglée');
    }
    if (!opened || opened.mock) return res.json({ mock: true, amount: Number(remaining) });
    res.json({ mock: false, client_secret: opened.client_secret, publishable_key: env.stripePublishableKey, amount: Number(remaining) });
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
        await settlePenaltyPayment(penalty.id, { amountReceived: intent.amount_received / 100 });
      } else {
        await preparePenaltyPayment(penalty.id, req.user!.id);
        await settlePenaltyPayment(penalty.id);
      }
    } else {
      await settlePenaltyPayment(penalty.id);
    }
    const full = await prisma.hostPenalty.findUniqueOrThrow({ where: { id: penalty.id }, include: penaltyInclude });
    res.json(serializeHostPenalty(full));
  }),
);

export default router;
