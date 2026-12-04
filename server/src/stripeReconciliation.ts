import type Stripe from 'stripe';
import { prisma } from './prisma.js';
import { getStripe } from './stripe.js';
import { saleRefundWhere, type SaleKind } from './refunds.js';

/**
 * Rapprochement avec Stripe : le grand-livre est équilibré par construction (réconciliation
 * interne), mais rien ne dit qu'il décrit ce qui s'est réellement passé chez Stripe. On compare
 * ici, objet par objet, nos montants à ceux de Stripe :
 *
 * - **encaissements** : réservation, dépassement (vente séparée), pénalité payée en ligne —
 *   montant reçu par le PaymentIntent contre le montant de la vente ;
 * - **remboursements** : somme des remboursements Stripe du PaymentIntent (réussis ou en
 *   cours) contre la somme du compte `refund` du grand-livre pour cette vente ;
 * - **versements** : montant du transfert Stripe contre le net viré du lot (`payouts.amount`).
 *
 * Lecture seule : n'écrit rien, ne corrige rien. Les écarts sont à instruire par un admin.
 * Borné : `limit` objets par catégorie, les plus récemment modifiés d'abord (`truncated`).
 */

export type DiscrepancyKind =
  | 'payment'
  | 'refund'
  | 'overstay_payment'
  | 'overstay_refund'
  | 'penalty_payment'
  | 'transfer'
  | 'missing';

export interface StripeDiscrepancy {
  kind: DiscrepancyKind;
  target_type: 'reservation' | 'host_penalty' | 'payout';
  target_id: string;
  stripe_id: string;
  /** Montant selon nos écritures. */
  expected: number;
  /** Montant selon Stripe (null : objet introuvable ou illisible). */
  actual: number | null;
  message: string;
}

export interface StripeReconciliation {
  mode: 'stripe' | 'mock';
  from: string;
  to: string;
  checked: { payments: number; overstays: number; penalties: number; transfers: number };
  discrepancies: StripeDiscrepancy[];
  /** Une catégorie a atteint `limit` : la fenêtre n'a pas été entièrement parcourue. */
  truncated: boolean;
}

export const DEFAULT_WINDOW_DAYS = 30;
export const DEFAULT_LIMIT = 200;

const round2 = (n: number) => Math.round(n * 100) / 100;
const fromCents = (n: number) => round2(n / 100);
const differs = (a: number, b: number) => Math.abs(a - b) >= 0.005;

/** Remboursements Stripe d'un PaymentIntent qui ont quitté (ou quittent) le compte. */
async function refundedOnStripe(stripe: Stripe, paymentIntent: string): Promise<number> {
  let total = 0;
  for await (const refund of stripe.refunds.list({ payment_intent: paymentIntent, limit: 100 })) {
    if (refund.status === 'succeeded' || refund.status === 'pending') total += refund.amount;
  }
  return fromCents(total);
}

async function refundedInLedger(reservationId: string, sale: SaleKind): Promise<number> {
  const agg = await prisma.ledgerEntry.aggregate({ where: saleRefundWhere(reservationId, sale), _sum: { amount: true } });
  return round2(Number(agg._sum.amount ?? 0));
}

const isMissing = (err: unknown) => (err as { code?: string } | null)?.code === 'resource_missing';

export async function reconcileWithStripe(options: { from?: Date; to?: Date; limit?: number } = {}): Promise<StripeReconciliation> {
  const to = options.to ?? new Date();
  const from = options.from ?? new Date(to.getTime() - DEFAULT_WINDOW_DAYS * 86_400_000);
  const limit = options.limit ?? DEFAULT_LIMIT;
  const result: StripeReconciliation = {
    mode: 'stripe',
    from: from.toISOString(),
    to: to.toISOString(),
    checked: { payments: 0, overstays: 0, penalties: 0, transfers: 0 },
    discrepancies: [],
    truncated: false,
  };
  const stripe = getStripe();
  if (!stripe) return { ...result, mode: 'mock' };

  const window = { gte: from, lt: to };
  const out = result.discrepancies;

  /** Encaissement d'un PaymentIntent, puis ses remboursements, contre nos écritures. */
  async function checkSale(input: {
    paymentIntent: string;
    targetId: string;
    targetType: 'reservation' | 'host_penalty';
    paid: number;
    kinds: { payment: DiscrepancyKind; refund?: DiscrepancyKind };
    ledgerRefunded?: () => Promise<number>;
  }) {
    let intent: Stripe.PaymentIntent;
    try {
      intent = await stripe!.paymentIntents.retrieve(input.paymentIntent);
    } catch (err) {
      out.push({
        kind: 'missing',
        target_type: input.targetType,
        target_id: input.targetId,
        stripe_id: input.paymentIntent,
        expected: input.paid,
        actual: null,
        message: isMissing(err) ? 'Paiement introuvable chez Stripe' : `Lecture Stripe impossible : ${String(err)}`,
      });
      return;
    }
    const received = fromCents(intent.amount_received ?? 0);
    if (intent.status !== 'succeeded' || differs(received, input.paid)) {
      out.push({
        kind: input.kinds.payment,
        target_type: input.targetType,
        target_id: input.targetId,
        stripe_id: intent.id,
        expected: input.paid,
        actual: received,
        message:
          intent.status !== 'succeeded'
            ? `Paiement enregistré, mais Stripe le dit « ${intent.status} »`
            : 'Montant encaissé différent du montant de la vente',
      });
    }
    if (input.kinds.refund && input.ledgerRefunded) {
      const [stripeRefunded, ledgerRefunded] = await Promise.all([
        refundedOnStripe(stripe!, intent.id),
        input.ledgerRefunded(),
      ]);
      if (differs(stripeRefunded, ledgerRefunded)) {
        out.push({
          kind: input.kinds.refund,
          target_type: input.targetType,
          target_id: input.targetId,
          stripe_id: intent.id,
          expected: ledgerRefunded,
          actual: stripeRefunded,
          message:
            stripeRefunded > ledgerRefunded
              ? 'Stripe a remboursé plus que le grand-livre ne le dit'
              : 'Le grand-livre compte un remboursement que Stripe n’a pas émis',
        });
      }
    }
  }

  // 1. Réservations payées (ou remboursées depuis) : modifiées dans la fenêtre.
  const reservations = await prisma.reservation.findMany({
    where: {
      paymentIntentId: { not: null },
      paymentStatus: { in: ['paid', 'partially_refunded', 'refunded'] },
      updatedAt: window,
    },
    select: { id: true, paymentIntentId: true, totalAmount: true },
    orderBy: { updatedAt: 'desc' },
    take: limit,
  });
  for (const r of reservations) {
    await checkSale({
      paymentIntent: r.paymentIntentId!,
      targetId: r.id,
      targetType: 'reservation',
      paid: round2(Number(r.totalAmount)),
      kinds: { payment: 'payment', refund: 'refund' },
      ledgerRefunded: () => refundedInLedger(r.id, 'booking'),
    });
  }
  result.checked.payments = reservations.length;

  // 2. Dépassements encaissés : vente séparée, sur son propre PaymentIntent.
  const overstays = await prisma.reservation.findMany({
    where: {
      overstayPaymentIntentId: { not: null },
      overstayStatus: { in: ['paid', 'partially_refunded', 'refunded'] },
      updatedAt: window,
    },
    select: { id: true, overstayPaymentIntentId: true, overstayAmount: true },
    orderBy: { updatedAt: 'desc' },
    take: limit,
  });
  for (const r of overstays) {
    await checkSale({
      paymentIntent: r.overstayPaymentIntentId!,
      targetId: r.id,
      targetType: 'reservation',
      paid: round2(Number(r.overstayAmount ?? 0)),
      kinds: { payment: 'overstay_payment', refund: 'overstay_refund' },
      ledgerRefunded: () => refundedInLedger(r.id, 'overstay'),
    });
  }
  result.checked.overstays = overstays.length;

  // 3. Pénalités réglées en ligne par l'hôte.
  const penalties = await prisma.hostPenalty.findMany({
    where: { paymentIntentId: { not: null }, paidAt: window },
    select: { id: true, paymentIntentId: true, paidAmount: true },
    orderBy: { paidAt: 'desc' },
    take: limit,
  });
  for (const p of penalties) {
    await checkSale({
      paymentIntent: p.paymentIntentId!,
      targetId: p.id,
      targetType: 'host_penalty',
      paid: round2(Number(p.paidAmount ?? 0)),
      kinds: { payment: 'penalty_payment' },
    });
  }
  result.checked.penalties = penalties.length;

  // 4. Versements : le transfert Stripe porte le net viré du lot.
  const payouts = await prisma.payout.findMany({
    where: { status: 'paid', stripeTransferId: { not: null }, updatedAt: window },
    select: { id: true, stripeTransferId: true, amount: true },
    orderBy: { updatedAt: 'desc' },
    take: limit,
  });
  for (const p of payouts) {
    const expected = round2(Number(p.amount));
    try {
      const transfer = await stripe.transfers.retrieve(p.stripeTransferId!);
      const amount = fromCents(transfer.amount);
      if (differs(amount, expected)) {
        out.push({
          kind: 'transfer',
          target_type: 'payout',
          target_id: p.id,
          stripe_id: transfer.id,
          expected,
          actual: amount,
          message: 'Montant transféré différent du net du lot',
        });
      }
    } catch (err) {
      out.push({
        kind: 'missing',
        target_type: 'payout',
        target_id: p.id,
        stripe_id: p.stripeTransferId!,
        expected,
        actual: null,
        message: isMissing(err) ? 'Transfert introuvable chez Stripe' : `Lecture Stripe impossible : ${String(err)}`,
      });
    }
  }
  result.checked.transfers = payouts.length;

  result.truncated = [reservations, overstays, penalties, payouts].some((rows) => rows.length >= limit);
  return result;
}
