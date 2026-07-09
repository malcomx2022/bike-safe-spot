import { Router, raw } from 'express';
import type { Request, Response } from 'express';
import { prisma } from '../prisma.js';
import { ApiError, asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { env, stripeEnabled } from '../env.js';
import { getStripe } from '../stripe.js';
import { serializeReservation } from '../serializers.js';

const router = Router();

const reservationInclude = {
  concierge: true,
  cyclist: { include: { profile: true } },
} as const;

/**
 * Idempotently settles a paid reservation: marks it paid + confirmed and writes
 * the commission ledger row using the active commission rate. Safe to call more
 * than once (from the confirm endpoint AND the Stripe webhook) — it no-ops if the
 * reservation is already paid / the commission already exists.
 */
async function settleReservation(reservationId: string) {
  const reservation = await prisma.reservation.findUnique({
    where: { id: reservationId },
    include: { concierge: true, commission: true },
  });
  if (!reservation) throw new ApiError(404, 'Réservation introuvable');

  const alreadyPaid = reservation.paymentStatus === 'paid';
  const settings = await prisma.commissionSetting.findFirst({ where: { isActive: true } });
  const rate = settings ? Number(settings.commissionRate) : env.defaultCommissionRate;
  const total = Number(reservation.totalAmount);
  const commissionAmount = Math.round(total * rate * 100) / 100;
  const ownerPayout = Math.round((total - commissionAmount) * 100) / 100;

  return prisma.$transaction(async (tx) => {
    const r = alreadyPaid
      ? await tx.reservation.findUnique({ where: { id: reservationId }, include: reservationInclude })
      : await tx.reservation.update({
          where: { id: reservationId },
          data: { paymentStatus: 'paid', status: 'confirmed' },
          include: reservationInclude,
        });
    if (!reservation.commission) {
      await tx.commission.create({
        data: {
          reservationId: reservation.id,
          ownerId: reservation.concierge.ownerId,
          commissionAmount,
          platformAmount: commissionAmount,
          ownerPayoutAmount: ownerPayout,
          commissionRate: rate,
          status: 'pending',
        },
      });
    }
    return r;
  });
}

async function loadOwnedReservation(reservationId: string, userId: string, role: string) {
  const reservation = await prisma.reservation.findUnique({
    where: { id: reservationId },
    include: { concierge: true },
  });
  if (!reservation) throw new ApiError(404, 'Réservation introuvable');
  if (reservation.cyclistId !== userId && role !== 'admin') {
    throw new ApiError(403, 'Accès refusé');
  }
  return reservation;
}

// POST /api/payments/:reservationId/intent
// Creates (or reuses) a Stripe PaymentIntent and returns its client secret.
// In mock mode (no Stripe key) it returns { mock: true } and the client should
// call /confirm directly.
router.post(
  '/:reservationId/intent',
  authenticate,
  asyncHandler(async (req, res) => {
    const reservation = await loadOwnedReservation(req.params.reservationId, req.user!.id, req.user!.role);
    if (reservation.paymentStatus === 'paid') {
      throw new ApiError(400, 'Cette réservation est déjà payée');
    }

    const stripe = getStripe();
    if (!stripe) {
      return res.json({ mock: true });
    }

    const amount = Math.round(Number(reservation.totalAmount) * 100);

    // Reuse an existing, still-open PaymentIntent if we already created one.
    if (reservation.paymentIntentId) {
      const existing = await stripe.paymentIntents.retrieve(reservation.paymentIntentId);
      if (existing.status !== 'canceled' && existing.status !== 'succeeded') {
        return res.json({
          mock: false,
          client_secret: existing.client_secret,
          publishable_key: env.stripePublishableKey,
        });
      }
    }

    const intent = await stripe.paymentIntents.create(
      {
        amount,
        currency: env.stripeCurrency,
        metadata: { reservationId: reservation.id, cyclistId: reservation.cyclistId },
        automatic_payment_methods: { enabled: true },
      },
      { idempotencyKey: `intent_${reservation.id}_${amount}` },
    );

    await prisma.reservation.update({
      where: { id: reservation.id },
      data: { paymentIntentId: intent.id },
    });

    res.json({ mock: false, client_secret: intent.client_secret, publishable_key: env.stripePublishableKey });
  }),
);

// POST /api/payments/:reservationId/confirm
// Verifies the payment succeeded (via Stripe, or immediately in mock mode) and
// settles the reservation. Idempotent.
router.post(
  '/:reservationId/confirm',
  authenticate,
  asyncHandler(async (req, res) => {
    const reservation = await loadOwnedReservation(req.params.reservationId, req.user!.id, req.user!.role);

    const stripe = getStripe();
    if (stripe) {
      if (!reservation.paymentIntentId) {
        throw new ApiError(400, "Aucun paiement en cours pour cette réservation");
      }
      const intent = await stripe.paymentIntents.retrieve(reservation.paymentIntentId);
      if (intent.status !== 'succeeded') {
        throw new ApiError(402, "Le paiement n'est pas confirmé");
      }
    }

    const settled = await settleReservation(reservation.id);
    res.json(serializeReservation(settled));
  }),
);

// POST /api/payments/:reservationId/pay
// Backwards-compatible mock settle (used only when Stripe is disabled).
router.post(
  '/:reservationId/pay',
  authenticate,
  asyncHandler(async (req, res) => {
    if (stripeEnabled()) {
      throw new ApiError(400, 'Utilisez /intent puis /confirm lorsque Stripe est activé');
    }
    const reservation = await loadOwnedReservation(req.params.reservationId, req.user!.id, req.user!.role);
    if (reservation.paymentStatus === 'paid') {
      throw new ApiError(400, 'Cette réservation est déjà payée');
    }
    const settled = await settleReservation(reservation.id);
    res.json(serializeReservation(settled));
  }),
);

// POST /api/payments/webhook — Stripe webhook (raw body, signature-verified).
// Mounted with a raw body parser; see index.ts (the JSON parser skips this path).
export const stripeWebhookHandler = [
  raw({ type: 'application/json' }),
  asyncHandler(async (req: Request, res: Response) => {
    const stripe = getStripe();
    if (!stripe || !env.stripeWebhookSecret) {
      return res.json({ received: true, mock: true });
    }
    const signature = req.header('stripe-signature');
    let event;
    try {
      event = stripe.webhooks.constructEvent(req.body, signature ?? '', env.stripeWebhookSecret);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'invalid signature';
      return res.status(400).json({ error: `Webhook signature verification failed: ${message}` });
    }

    if (event.type === 'payment_intent.succeeded') {
      const intent = event.data.object as { metadata?: { reservationId?: string } };
      const reservationId = intent.metadata?.reservationId;
      if (reservationId) {
        try {
          await settleReservation(reservationId);
        } catch (err) {
          // eslint-disable-next-line no-console
          console.error('Failed to settle reservation from webhook', reservationId, err);
        }
      }
    }

    res.json({ received: true });
  }),
];

export default router;
