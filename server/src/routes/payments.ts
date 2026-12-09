import { Router, raw } from 'express';
import { creditNoShowRelets } from '../noShow.js';
import type { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../prisma.js';
import { ApiError, asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/authorize.js';
import { env, stripeEnabled } from '../env.js';
import { getStripe } from '../stripe.js';
import { serializeReservation } from '../serializers.js';
import { generateReceiptPdf, type ReceiptData } from '../pdf.js';
import { commissionTerms, recordSale } from '../settlement.js';
import { onInvoicePaid, onInvoicePaymentFailed, onSubscriptionDeleted } from '../passes.js';
import { acquiredAmount, recordRefund, refundReservation, saleRefundWhere } from '../refunds.js';
import { syncExternalRefunds, holdForChargeback, closeChargeback, refundOrphanPayment,
  refundOrphanOverstayPayment,
  onRefundFailed, type ChargebackLike } from '../stripeSync.js';
import { connectAccountReady, syncConnectAccount } from '../connect.js';
import { sendEmail, receiptEmailHtml } from '../email.js';
import {
  settleOverstay,
  overstayReceiptData,
  overstayRefunded,
  refundOverstay,
  OVERSTAY_REFUNDABLE,
} from '../overstay.js';
import { onPenaltyPaymentSucceeded } from '../penaltyRecovery.js';
import { sendPushToUser } from '../push.js';
import { isNotificationEnabled } from '../notifications.js';
import { emitAvailabilityChanged } from '../events.js';
import { recordAudit } from '../audit.js';
import { logger } from '../logger.js';
import { validateBody } from '../middleware/validate.js';
import { z } from 'zod';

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
function buildReceiptData(reservation: any): ReceiptData {
  const profile = reservation.cyclist?.profile;
  const concierge = reservation.concierge;
  return {
    reservationId: reservation.id,
    issuedAt: new Date(),
    customerName: profile?.fullName ?? '',
    customerEmail: profile?.email ?? reservation.cyclist?.email ?? '',
    conciergeName: concierge?.name ?? '',
    conciergeAddress: concierge ? [concierge.address, concierge.postalCode, concierge.city].filter(Boolean).join(', ') : '',
    startDate: new Date(reservation.startDate),
    endDate: new Date(reservation.endDate),
    total: Number(reservation.totalAmount),
    currency: env.stripeCurrency,
  };
}

/** Emails the paid-reservation confirmation with the PDF receipt attached (best-effort). */
async function sendReceiptEmail(reservation: any) {
  try {
    const data = buildReceiptData(reservation);
    if (!data.customerEmail) return;
    if (!(await isNotificationEnabled(reservation.cyclistId, 'payment_receipt'))) return;
    const pdf = await generateReceiptPdf(data);
    const fmt = (d: Date) => new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'short' }).format(d);
    const money = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: data.currency.toUpperCase() }).format(data.total);
    await sendEmail({
      to: data.customerEmail,
      subject: 'Votre reçu BikeConciergerie',
      html: receiptEmailHtml({
        customerName: data.customerName,
        conciergeName: data.conciergeName,
        total: money,
        start: fmt(data.startDate),
        end: fmt(data.endDate),
      }),
      attachments: [{ filename: `recu-${reservation.id}.pdf`, content: pdf }],
    });
  } catch (err) {
    console.error('Failed to send receipt email', reservation.id, err);
  }
}

/** Pushes the payment confirmation to the cyclist's devices (best-effort, opt-out aware). */
async function sendReceiptPush(reservation: any) {
  if (!(await isNotificationEnabled(reservation.cyclistId, 'payment_receipt', 'push'))) return;
  const money = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: env.stripeCurrency.toUpperCase() }).format(
    Number(reservation.totalAmount),
  );
  await sendPushToUser(reservation.cyclistId, {
    title: 'Paiement confirmé',
    body: `Votre réservation à ${reservation.concierge.name} est confirmée (${money}).`,
    url: '/reservations',
  });
}

/** Un règlement concurrent est passé entre la lecture et le passage conditionnel. */
class SettledMeanwhile extends Error {}

async function settleReservation(reservationId: string) {
  const reservation = await prisma.reservation.findUnique({
    where: { id: reservationId },
    include: { concierge: true, commission: true, cyclist: { include: { profile: true } } },
  });
  if (!reservation) throw new ApiError(404, 'Réservation introuvable');

  const alreadyPaid = reservation.paymentStatus === 'paid';
  // Never resurrect a cancelled or refunded booking: taking money for it would
  // charge the cyclist without a valid reservation, and the settlement would
  // either duplicate or skip the commission/ledger entry.
  if (!alreadyPaid) {
    if (
      reservation.status === 'cancelled' ||
      ['refunded', 'partially_refunded'].includes(reservation.paymentStatus)
    ) {
      throw new ApiError(409, 'Cette réservation est annulée ou remboursée : elle ne peut plus être payée');
    }
    if (['in_progress', 'completed'].includes(reservation.status)) {
      throw new ApiError(409, 'Cette réservation ne peut plus être payée');
    }
  }
  const terms = await commissionTerms();

  let lostRace = false;
  const result = await prisma.$transaction(async (tx) => {
    if (!alreadyPaid) {
      // Passage conditionnel : une annulation tombée entre la lecture et ici ne doit pas être
      // effacée par le règlement (Lot A) — le statut est revérifié par la base elle-même.
      const claimed = await tx.reservation.updateMany({
        where: {
          id: reservationId,
          status: { in: ['pending', 'confirmed'] },
          paymentStatus: { notIn: ['paid', 'refunded', 'partially_refunded'] },
        },
        data: { paymentStatus: 'paid', status: 'confirmed' },
      });
      if (claimed.count === 0) {
        const now = await tx.reservation.findUnique({ where: { id: reservationId } });
        if (now?.paymentStatus === 'paid') throw new SettledMeanwhile();
        throw new ApiError(409, 'Cette réservation est annulée ou remboursée : elle ne peut plus être payée');
      }
    }
    const r = await tx.reservation.findUnique({ where: { id: reservationId }, include: reservationInclude });
    if (!reservation.commission) {
      // Commission + grand-livre : même écriture que les périodes de pass (settlement.ts).
      await recordSale(tx, {
        reservationId: reservation.id,
        ownerId: reservation.concierge.ownerId,
        total: Number(reservation.totalAmount),
        terms,
        description: 'Paiement réservation',
      });
    }
    return r;
  }).catch(async (err) => {
    // /confirm et le webhook Stripe (ou deux /confirm) arrivent parfois ensemble : la
    // commission est unique par réservation, le perdant annule donc toute sa transaction.
    // La vente est écrite une seule fois — il rend la réservation réglée, sans rien renvoyer.
    if ((err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') || err instanceof SettledMeanwhile) {
      const settled = await prisma.reservation.findUnique({
        where: { id: reservationId },
        include: reservationInclude,
      });
      if (settled?.paymentStatus === 'paid') {
        lostRace = true;
        return settled;
      }
    }
    throw err;
  });
  if (lostRace) return result;

  // Only notify on the transition to paid, not on repeated (idempotent) calls.
  if (!alreadyPaid) {
    await sendReceiptEmail(reservation);
    await sendReceiptPush(reservation);
    // P1-11 : cette réservation reloue peut-être la place d'une non-présentation du site.
    // Hors de la réponse : la tâche des rappels reprend ce qui échouerait ici.
    void creditNoShowRelets(new Date(), reservation.conciergeId).catch((err) =>
      logger.error('no_show.relet_failed', { concierge_id: reservation.conciergeId, error: String(err) }),
    );
  }
  return result;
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
    if (
      reservation.status === 'cancelled' ||
      ['refunded', 'partially_refunded'].includes(reservation.paymentStatus)
    ) {
      throw new ApiError(409, 'Cette réservation est annulée ou remboursée : elle ne peut plus être payée');
    }
    if (['in_progress', 'completed'].includes(reservation.status)) {
      throw new ApiError(409, 'Cette réservation ne peut plus être payée');
    }

    const stripe = getStripe();
    if (!stripe) {
      return res.json({ mock: true });
    }

    const amount = Math.round(Number(reservation.totalAmount) * 100);

    // Reuse an existing, still-open PaymentIntent if we already created one.
    if (reservation.paymentIntentId) {
      const existing = await stripe.paymentIntents.retrieve(reservation.paymentIntentId);
      // Lot Y : un paiement déjà abouti (webhook pas encore reçu) règle la réservation ; en
      // créer un second faisait payer deux fois.
      if (existing.status === 'succeeded') {
        await settleReservation(reservation.id);
        throw new ApiError(409, 'Le paiement a déjà abouti : la réservation est réglée');
      }
      if (existing.status !== 'canceled') {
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

/** Réservation dont le dépassement attend son paiement — sinon 409 (réglé, abandonné, inexistant). */
async function loadOverstayDue(reservationId: string, userId: string, role: string) {
  const reservation = await loadOwnedReservation(reservationId, userId, role);
  if (reservation.overstayStatus === 'paid') throw new ApiError(409, 'Ce dépassement est déjà réglé');
  if (reservation.overstayStatus !== 'pending') {
    throw new ApiError(409, 'Aucun dépassement à régler pour cette réservation');
  }
  return reservation;
}

// POST /api/payments/:reservationId/overstay/intent
// Paiement **séparé** du dépassement constaté au check-out : même parcours que la
// réservation (intent puis confirm), mais son propre PaymentIntent (`metadata.kind`).
router.post(
  '/:reservationId/overstay/intent',
  authenticate,
  asyncHandler(async (req, res) => {
    const reservation = await loadOverstayDue(req.params.reservationId, req.user!.id, req.user!.role);
    const stripe = getStripe();
    if (!stripe) return res.json({ mock: true });

    const amount = Math.round(Number(reservation.overstayAmount) * 100);
    if (reservation.overstayPaymentIntentId) {
      const existing = await stripe.paymentIntents.retrieve(reservation.overstayPaymentIntentId);
      // Lot Y : déjà payé (webhook en retard) ⇒ réglé ici, jamais un second paiement.
      if (existing.status === 'succeeded') {
        await settleOverstay(reservation.id);
        throw new ApiError(409, 'Le paiement de ce dépassement a déjà abouti : il est réglé');
      }
      if (existing.status !== 'canceled') {
        return res.json({ mock: false, client_secret: existing.client_secret, publishable_key: env.stripePublishableKey });
      }
    }
    const intent = await stripe.paymentIntents.create(
      {
        amount,
        currency: env.stripeCurrency,
        metadata: { reservationId: reservation.id, cyclistId: reservation.cyclistId, kind: 'overstay' },
        automatic_payment_methods: { enabled: true },
      },
      { idempotencyKey: `overstay_${reservation.id}_${amount}` },
    );
    await prisma.reservation.update({
      where: { id: reservation.id },
      data: { overstayPaymentIntentId: intent.id },
    });
    res.json({ mock: false, client_secret: intent.client_secret, publishable_key: env.stripePublishableKey });
  }),
);

// POST /api/payments/:reservationId/overstay/confirm — vérifie le paiement (Stripe, ou
// d'emblée en mock) et encaisse le dépassement. Idempotent.
router.post(
  '/:reservationId/overstay/confirm',
  authenticate,
  asyncHandler(async (req, res) => {
    const reservation = await loadOwnedReservation(req.params.reservationId, req.user!.id, req.user!.role);
    if (reservation.overstayStatus !== 'paid') {
      await loadOverstayDue(req.params.reservationId, req.user!.id, req.user!.role);
      const stripe = getStripe();
      if (stripe) {
        if (!reservation.overstayPaymentIntentId) {
          throw new ApiError(400, 'Aucun paiement en cours pour ce dépassement');
        }
        const intent = await stripe.paymentIntents.retrieve(reservation.overstayPaymentIntentId);
        if (intent.status !== 'succeeded') throw new ApiError(402, "Le paiement n'est pas confirmé");
      }
    }
    const settled = await settleOverstay(reservation.id);
    res.json(serializeReservation(settled));
  }),
);

// GET /api/payments/:reservationId/overstay/receipt — reçu PDF du dépassement, distinct
// de celui de la réservation.
router.get(
  '/:reservationId/overstay/receipt',
  authenticate,
  asyncHandler(async (req, res) => {
    const reservation = await prisma.reservation.findUnique({
      where: { id: req.params.reservationId },
      include: { concierge: true, cyclist: { include: { profile: true } } },
    });
    if (!reservation) throw new ApiError(404, 'Réservation introuvable');
    if (reservation.cyclistId !== req.user!.id && req.user!.role !== 'admin') {
      throw new ApiError(403, 'Accès refusé');
    }
    // Comme pour la réservation : un remboursement partiel garde le reçu, qui le mentionne.
    if (!OVERSTAY_REFUNDABLE.includes(reservation.overstayStatus ?? '')) {
      throw new ApiError(400, "Le reçu n'est disponible qu'après paiement");
    }
    const pdf = await generateReceiptPdf(overstayReceiptData(reservation, await overstayRefunded(reservation.id)));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="recu-depassement-${reservation.id}.pdf"`);
    res.send(pdf);
  }),
);

// POST /api/payments/:reservationId/overstay/refund — admin : rembourse tout ou partie d'un
// dépassement encaissé (`amount` absent : tout ce qui reste acquis). Motif obligatoire, tracé.
router.post(
  '/:reservationId/overstay/refund',
  authenticate,
  requireRole('admin'),
  validateBody(
    z.object({
      amount: z.number().positive().optional(),
      reason: z.string().trim().min(3).max(500),
    }),
  ),
  asyncHandler(async (req, res) => {
    const { reservation, refund } = await refundOverstay(req.params.reservationId, req.body.amount);
    await recordAudit({
      actorId: req.user!.id,
      action: 'overstay.refund',
      targetType: 'reservation',
      targetId: reservation.id,
      metadata: { amount: refund, reason: req.body.reason, overstay_status: reservation.overstayStatus },
      ip: req.ip,
    });
    res.json({ ...serializeReservation(reservation), refund_amount: refund });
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
    if (
      reservation.status === 'cancelled' ||
      ['refunded', 'partially_refunded'].includes(reservation.paymentStatus)
    ) {
      throw new ApiError(409, 'Cette réservation est annulée ou remboursée : elle ne peut plus être payée');
    }
    if (['in_progress', 'completed'].includes(reservation.status)) {
      throw new ApiError(409, 'Cette réservation ne peut plus être payée');
    }
    const settled = await settleReservation(reservation.id);
    res.json(serializeReservation(settled));
  }),
);

// POST /api/payments/:reservationId/refund — admin refunds a paid reservation.
router.post(
  '/:reservationId/refund',
  authenticate,
  requireRole('admin'),
  // Le motif est exigé : un remboursement total est irréversible et n'est
  // rattaché à aucun litige qui l'expliquerait.
  validateBody(z.object({ reason: z.string().trim().min(3, 'Motif requis').max(2000) })),
  asyncHandler(async (req, res) => {
    const reservation = await prisma.reservation.findUnique({
      where: { id: req.params.reservationId },
      include: { concierge: true, commission: { include: { payout: true } }, cyclist: { include: { profile: true } } },
    });
    if (!reservation) throw new ApiError(404, 'Réservation introuvable');
    // Une réservation déjà remboursée en partie se rembourse pour ce qui reste payé.
    if (!['paid', 'partially_refunded'].includes(reservation.paymentStatus)) {
      throw new ApiError(400, 'Seules les réservations payées peuvent être remboursées');
    }
    // Lot A : tout ce qui reste acquis, calculé, remboursé et écrit sous le verrou de la
    // réservation (deux clics ⇒ un seul remboursement ; période de pass ⇒ 409).
    const { updated, refundAmount } = await refundReservation({
      reservationId: reservation.id,
      load: (tx) =>
        tx.reservation.findUnique({ where: { id: reservation.id }, include: { commission: { include: { payout: true } } } }),
      plan: (r) => {
        if (!['paid', 'partially_refunded'].includes(r.paymentStatus)) {
          throw new ApiError(409, 'Cette réservation vient d’être remboursée : rechargez-la');
        }
        return { refund: acquiredAmount(r), rule: 'prorata' };
      },
      write: async (tx, r, refund, stripeIds) => {
        await recordRefund(tx, {
          reservation: r,
          refund,
          rule: 'prorata',
          cancellation: false,
          description: 'Remboursement total (admin)',
          ...stripeIds,
        });
        const fresh = await tx.reservation.findUniqueOrThrow({ where: { id: r.id }, include: reservationInclude });
        return { updated: fresh, refundAmount: refund };
      },
    });

    emitAvailabilityChanged(reservation.conciergeId);

    // Un remboursement Stripe sans trace de son auteur : `dispute.resolve` fait
    // la même opération et est consigné depuis toujours.
    await recordAudit({
      actorId: req.user!.id,
      action: 'payment.refund',
      targetType: 'reservation',
      targetId: reservation.id,
      metadata: {
        amount: refundAmount,
        reason: req.body.reason,
        commission_id: reservation.commission?.id ?? null,
        commission_was_paid_out: reservation.commission?.status === 'paid',
      },
      ip: req.ip,
    });

    // Best-effort refund notification.
    const email = reservation.cyclist?.profile?.email ?? reservation.cyclist?.email;
    if (email) {
      const amount = new Intl.NumberFormat('fr-FR', {
        style: 'currency',
        currency: env.stripeCurrency.toUpperCase(),
      }).format(refundAmount);
      await sendEmail({
        to: email,
        subject: 'Remboursement de votre réservation BikeConciergerie',
        html: `<div style="font-family:Arial,sans-serif"><h2 style="color:#16a34a">BikeConciergerie</h2>
          <p>Votre réservation a été annulée et remboursée pour un montant de <strong>${amount}</strong>.</p>
          <p style="color:#6b7280;font-size:12px">Le remboursement peut prendre quelques jours à apparaître selon votre banque.</p></div>`,
      });
    }

    res.json(serializeReservation(updated));
  }),
);

// GET /api/payments/:reservationId/receipt — PDF receipt for a paid reservation.
router.get(
  '/:reservationId/receipt',
  authenticate,
  asyncHandler(async (req, res) => {
    const reservation = await prisma.reservation.findUnique({
      where: { id: req.params.reservationId },
      include: { concierge: true, cyclist: { include: { profile: true } } },
    });
    if (!reservation) throw new ApiError(404, 'Réservation introuvable');
    if (reservation.cyclistId !== req.user!.id && req.user!.role !== 'admin') {
      throw new ApiError(403, 'Accès refusé');
    }
    // P1-10 : une annulation avec frais ou un litige partiel laisse `partially_refunded` ;
    // le reçu reste dû et indique ce qui a été rendu.
    if (!['paid', 'partially_refunded'].includes(reservation.paymentStatus)) {
      throw new ApiError(400, "Le reçu n'est disponible qu'après paiement");
    }
    // Le remboursement d'un dépassement a son propre reçu : il n'est pas compté ici.
    const refunded = await prisma.ledgerEntry.aggregate({
      where: saleRefundWhere(reservation.id, 'booking'),
      _sum: { amount: true },
    });
    const pdf = await generateReceiptPdf({
      ...buildReceiptData(reservation),
      refunded: Number(refunded._sum.amount ?? 0),
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="recu-${reservation.id}.pdf"`);
    res.send(pdf);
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
    // Lot L : deux points de réception Stripe peuvent viser cette URL — celui de la plateforme
    // (STRIPE_WEBHOOK_SECRET) et celui des comptes connectés (STRIPE_CONNECT_WEBHOOK_SECRET),
    // chacun avec son secret. L'événement est accepté s'il est signé par l'un des deux.
    const secrets = [env.stripeWebhookSecret, env.stripeConnectWebhookSecret].filter(Boolean);
    let event: ReturnType<typeof stripe.webhooks.constructEvent> | undefined;
    let lastError: unknown;
    for (const secret of secrets) {
      try {
        event = stripe.webhooks.constructEvent(req.body, signature ?? '', secret);
        break;
      } catch (err) {
        lastError = err;
      }
    }
    if (!event) {
      const message = lastError instanceof Error ? lastError.message : 'invalid signature';
      return res.status(400).json({ error: `Webhook signature verification failed: ${message}` });
    }
    // Un événement d'un compte connecté (`event.account`) ne sert qu'à l'état de ce compte :
    // un paiement, un remboursement ou une facture y appartiennent à l'hôte, pas à la plateforme.
    if ((event as { account?: string }).account && event.type !== 'account.updated') {
      return res.json({ received: true, ignored: true });
    }

    if (event.type === 'payment_intent.succeeded') {
      const intent = event.data.object as {
        id: string;
        amount_received?: number | null;
        metadata?: { reservationId?: string; penaltyId?: string; kind?: string };
      };
      const reservationId = intent.metadata?.reservationId;
      // Paiement direct d'une pénalité d'hôte (DECISIONS_JURIDIQUES § 7.2).
      if (intent.metadata?.kind === 'penalty' && intent.metadata.penaltyId) {
        try {
          // Lot M : soldée au montant réellement encaissé, jamais au seul reste dû.
          // Lot AC : une pénalité qui n'est plus due (remise, soldée) ou un paiement insuffisant
          // est rendu en entier, jamais encaissé sans écriture.
          await onPenaltyPaymentSucceeded(intent, intent.metadata.penaltyId);
        } catch (err) {
          logger.error('stripe.webhook_penalty_failed', {
            penalty_id: intent.metadata.penaltyId,
            error: err instanceof Error ? err.message : String(err),
          });
          if (err instanceof ApiError && err.status < 500) return res.json({ received: true, skipped: true });
          return res.status(500).json({ error: 'Settlement failed' });
        }
      } else if (reservationId) {
        try {
          // Le dépassement a son propre PaymentIntent : il ne règle jamais la réservation.
          if (intent.metadata?.kind === 'overstay') await settleOverstay(reservationId);
          else await settleReservation(reservationId);
        } catch (err) {
          logger.error('stripe.webhook_settle_failed', {
            reservation_id: reservationId,
            error: err instanceof Error ? err.message : String(err),
          });
          // A business refusal (booking cancelled/refunded in the meantime) must not
          // make Stripe retry forever; it needs a manual refund. Any other failure
          // is transient: answer 5xx so Stripe retries instead of losing the payment.
          if (err instanceof ApiError && err.status < 500) {
            // Lot A : réservation annulée avant d'être réglée ⇒ le paiement est rendu en entier.
            // Lot Y : un dépassement abandonné ou prescrit avant son paiement aussi.
            {
              try {
                if (intent.metadata?.kind === 'overstay') await refundOrphanOverstayPayment(intent, reservationId);
                else await refundOrphanPayment(intent, reservationId);
              } catch (refundErr) {
                logger.error('stripe.orphan_refund_failed', { reservation_id: reservationId, error: String(refundErr) });
                return res.status(500).json({ error: 'Refund failed' });
              }
            }
            return res.json({ received: true, skipped: true });
          }
          return res.status(500).json({ error: 'Settlement failed' });
        }
      }
    } else if (
      event.type === 'charge.refunded' ||
      event.type === 'charge.dispute.created' ||
      event.type === 'charge.dispute.closed'
    ) {
      // P1-7b : remboursements et contestations faits hors application. Un échec répond 5xx
      // pour que Stripe rejoue ; chaque écriture est dédupliquée par sa référence Stripe.
      try {
        if (event.type === 'charge.refunded') {
          const intent = (event.data.object as { payment_intent?: string | { id: string } | null }).payment_intent;
          const intentId = typeof intent === 'string' ? intent : intent?.id;
          if (intentId) await syncExternalRefunds(intentId);
        } else if (event.type === 'charge.dispute.created') {
          await holdForChargeback(event.data.object as unknown as ChargebackLike);
        } else {
          await closeChargeback(event.data.object as unknown as ChargebackLike);
        }
      } catch (err) {
        logger.error('stripe.webhook_sync_failed', {
          type: event.type,
          error: err instanceof Error ? err.message : String(err),
        });
        return res.status(500).json({ error: 'Sync failed' });
      }
    } else if (event.type === 'refund.failed' || event.type === 'refund.updated' || event.type === 'charge.refund.updated') {
      // Lot Y : un remboursement écrit mais refusé ensuite par la banque — alerte, une fois.
      try {
        await onRefundFailed(event.data.object as unknown as Parameters<typeof onRefundFailed>[0]);
      } catch (err) {
        logger.error('stripe.webhook_refund_failed_sync', { type: event.type, error: err instanceof Error ? err.message : String(err) });
        return res.status(500).json({ error: 'Sync failed' });
      }
    } else if (
      event.type === 'invoice.paid' ||
      event.type === 'invoice.payment_failed' ||
      event.type === 'customer.subscription.deleted'
    ) {
      // Lot B3 : abonnements de pass. Chaque période payée est écrite une seule fois
      // (stripe_invoice_id unique) ; un échec répond 5xx pour que Stripe rejoue.
      try {
        if (event.type === 'invoice.paid') await onInvoicePaid(event.data.object);
        else if (event.type === 'invoice.payment_failed') await onInvoicePaymentFailed(event.data.object);
        else await onSubscriptionDeleted(event.data.object);
      } catch (err) {
        logger.error('stripe.webhook_pass_failed', {
          type: event.type,
          error: err instanceof Error ? err.message : String(err),
        });
        return res.status(500).json({ error: 'Pass sync failed' });
      }
    } else if (event.type === 'account.updated') {
      // Keep the owner's cached payout readiness in sync with their Connect account.
      const account = event.data.object as Parameters<typeof connectAccountReady>[0] & { id: string };
      try {
        await syncConnectAccount(account.id, connectAccountReady(account));
      } catch (err) {
        logger.error('stripe.webhook_connect_failed', {
          account_id: account.id,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    res.json({ received: true });
  }),
];

export default router;
