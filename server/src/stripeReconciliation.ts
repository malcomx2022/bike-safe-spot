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
 * - **versements** : montant du transfert Stripe contre le net viré du lot (`payouts.amount`) ;
 * - **périodes de pass** (Lot T) : payées par la facture de l'abonnement, pas par un
 *   PaymentIntent de la réservation — montant payé de la facture contre la période, puis
 *   remboursements du paiement de la facture.
 *
 * Les contestations perdues (`DISPUTE-…`) sont au compte `refund` du grand-livre mais ne sont
 * pas des remboursements Stripe : elles sont exclues de la comparaison (Lot T).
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
  | 'pass_payment'
  | 'pass_refund'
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
  checked: { payments: number; overstays: number; penalties: number; passes: number; transfers: number };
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
  const agg = await prisma.ledgerEntry.aggregate({
    // Lot T : une contestation perdue n'est pas un remboursement Stripe.
    where: { AND: [saleRefundWhere(reservationId, sale), { NOT: { reference: { contains: 'DISPUTE-' } } }] },
    _sum: { amount: true },
  });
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
    checked: { payments: 0, overstays: 0, penalties: 0, passes: 0, transfers: 0 },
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

  // 4. Lot T : périodes de pass, réglées par la facture de l'abonnement.
  const periods = await prisma.reservation.findMany({
    where: {
      stripeInvoiceId: { not: null },
      paymentStatus: { in: ['paid', 'partially_refunded', 'refunded'] },
      updatedAt: window,
    },
    select: { id: true, stripeInvoiceId: true, totalAmount: true },
    orderBy: { updatedAt: 'desc' },
    take: limit,
  });
  for (const r of periods) {
    const invoiceId = r.stripeInvoiceId!;
    const expected = round2(Number(r.totalAmount));
    let invoice: Stripe.Invoice;
    try {
      invoice = await stripe.invoices.retrieve(invoiceId);
    } catch (err) {
      out.push({
        kind: 'missing',
        target_type: 'reservation',
        target_id: r.id,
        stripe_id: invoiceId,
        expected,
        actual: null,
        message: isMissing(err) ? 'Facture introuvable chez Stripe' : `Lecture Stripe impossible : ${String(err)}`,
      });
      continue;
    }
    const paid = fromCents(invoice.amount_paid ?? 0);
    if (invoice.status !== 'paid' || differs(paid, expected)) {
      out.push({
        kind: 'pass_payment',
        target_type: 'reservation',
        target_id: r.id,
        stripe_id: invoiceId,
        expected,
        actual: paid,
        message:
          invoice.status !== 'paid'
            ? `Période enregistrée, mais Stripe dit la facture « ${invoice.status} »`
            : 'Montant payé de la facture différent de la période',
      });
    }
    try {
      const list = await stripe.invoicePayments.list({ invoice: invoiceId, limit: 1 });
      const pi = list.data[0]?.payment?.payment_intent;
      const intent = typeof pi === 'string' ? pi : (pi?.id ?? null);
      if (!intent) continue;
      const [stripeRefunded, ledgerRefunded] = await Promise.all([refundedOnStripe(stripe, intent), refundedInLedger(r.id, 'booking')]);
      if (differs(stripeRefunded, ledgerRefunded)) {
        out.push({
          kind: 'pass_refund',
          target_type: 'reservation',
          target_id: r.id,
          stripe_id: intent,
          expected: ledgerRefunded,
          actual: stripeRefunded,
          message:
            stripeRefunded > ledgerRefunded
              ? 'Stripe a remboursé plus que le grand-livre ne le dit'
              : 'Le grand-livre compte un remboursement que Stripe n’a pas émis',
        });
      }
    } catch (err) {
      out.push({
        kind: 'missing',
        target_type: 'reservation',
        target_id: r.id,
        stripe_id: invoiceId,
        expected,
        actual: null,
        message: `Paiement de la facture illisible : ${String(err)}`,
      });
    }
  }
  result.checked.passes = periods.length;

  // 5. Versements : le transfert Stripe porte le net viré du lot.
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

  result.truncated = [reservations, overstays, penalties, periods, payouts].some((rows) => rows.length >= limit);
  return result;
}
