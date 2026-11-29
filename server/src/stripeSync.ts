import type { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';
import { getStripe } from './stripe.js';
import {
  APP_REFUND_METADATA,
  acquiredAmount,
  clawbackOwnerShare,
  detachFromUnpaidPayout,
  recordRefund,
} from './refunds.js';
import { recordAudit } from './audit.js';
import { logger } from './logger.js';
import { sendEmail, escapeHtml } from './email.js';
import { emitAvailabilityChanged } from './events.js';

/**
 * P1-7b — ce que Stripe fait sans passer par l'application :
 * - `charge.refunded` : remboursement émis depuis le tableau de bord Stripe ⇒ écrit comme
 *   un remboursement ordinaire (règle `prorata`, reprise de la part hôte si déjà versée) ;
 * - `charge.dispute.created` : contestation bancaire ⇒ commission gelée (`on_hold`, hors
 *   des lots) et admins alertés ;
 * - `charge.dispute.closed` : gagnée ⇒ commission dégelée ; perdue ⇒ remboursement écrit.
 *
 * Chaque écriture porte la référence de l'objet Stripe d'origine et se fait sous un verrou
 * par réservation : un webhook rejoué ou livré deux fois n'écrit jamais deux fois.
 */

const round2 = (n: number) => Math.round(n * 100) / 100;
const withCommission = { commission: { include: { payout: true } } } as const;
type LedgerDb = Pick<Prisma.TransactionClient, 'ledgerEntry'>;

/** Sérialise les synchronisations d'une même réservation (livraisons concurrentes). */
async function lockReservation(tx: Prisma.TransactionClient, reservationId: string) {
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${reservationId}))`;
}

async function refundedInLedger(db: LedgerDb, reservationId: string, reference?: string) {
  const agg = await db.ledgerEntry.aggregate({
    where: { reservationId, account: 'refund', ...(reference ? { reference } : {}) },
    _sum: { amount: true },
  });
  return round2(Number(agg._sum.amount ?? 0));
}

/** Alerte best-effort : un échec d'envoi ne doit pas faire rejouer le webhook. */
async function alertAdmins(subject: string, lines: string[]) {
  try {
    const admins = await prisma.user.findMany({
      where: { isActive: true, roles: { some: { role: 'admin' } } },
      select: { email: true },
    });
    const html = `<div style="font-family:Arial,sans-serif"><h2 style="color:#b91c1c">BikeConciergerie — alerte paiement</h2>${lines
      .map((l) => `<p>${escapeHtml(l)}</p>`)
      .join('')}</div>`;
    await Promise.all(admins.map((a) => sendEmail({ to: a.email, subject, html })));
  } catch (err) {
    logger.error('stripe.admin_alert_failed', { error: err instanceof Error ? err.message : String(err) });
  }
}

/** Reprise de la part hôte quand l'argent est déjà parti : un refus ne bloque rien (le
 *  remboursement a eu lieu), il est signalé pour traitement manuel. */
async function tryClawback(
  reservation: Parameters<typeof clawbackOwnerShare>[0],
  amount: number,
): Promise<{ id: string | null; failed: boolean }> {
  try {
    return { id: await clawbackOwnerShare(reservation, amount, 'prorata'), failed: false };
  } catch (err) {
    logger.error('stripe.clawback_failed', {
      reservation_id: reservation.id,
      error: err instanceof Error ? err.message : String(err),
    });
    return { id: null, failed: true };
  }
}

const findReservation = (paymentIntentId: string) =>
  prisma.reservation.findFirst({ where: { paymentIntentId }, include: withCommission });

type ReservationWithCommission = NonNullable<Awaited<ReturnType<typeof findReservation>>>;

/**
 * Écrit les remboursements faits dans Stripe et absents du grand-livre. Le montant manquant
 * est borné deux fois : par les remboursements Stripe non émis par l'application, et par
 * l'écart total Stripe − total écrit (ce qui couvre les remboursements de l'application
 * antérieurs à la marque `APP_REFUND_METADATA`). Retourne le montant écrit.
 */
export async function syncExternalRefunds(paymentIntentId: string): Promise<number> {
  const stripe = getStripe();
  if (!stripe) return 0;
  const reservation = await findReservation(paymentIntentId);
  if (!reservation) {
    logger.warn('stripe.refund_unknown_reservation', { payment_intent: paymentIntentId });
    return 0;
  }

  const refunds = await stripe.refunds.list({ payment_intent: paymentIntentId, limit: 100 });
  const live = refunds.data.filter((r) => r.status === 'succeeded' || r.status === 'pending');
  const euros = (list: typeof live) => round2(list.reduce((s, r) => s + r.amount, 0) / 100);
  const stripeTotal = euros(live);
  const external = euros(live.filter((r) => r.metadata?.source !== APP_REFUND_METADATA.source));
  const reference = `STRIPE-${paymentIntentId}`;

  const missing = async (db: LedgerDb, r: ReservationWithCommission) => {
    const [all, synced] = await Promise.all([refundedInLedger(db, r.id), refundedInLedger(db, r.id, reference)]);
    return round2(Math.min(external - synced, stripeTotal - all, acquiredAmount(r)));
  };

  const planned = await missing(prisma, reservation);
  if (planned <= 0) return 0;
  const clawback = await tryClawback(reservation, planned);

  const written = await prisma.$transaction(async (tx) => {
    await lockReservation(tx, reservation.id);
    const fresh = await tx.reservation.findUniqueOrThrow({ where: { id: reservation.id }, include: withCommission });
    const amount = await missing(tx, fresh);
    if (amount <= 0) return 0;
    await recordRefund(tx, {
      reservation: fresh,
      refund: amount,
      rule: 'prorata',
      cancellation: false,
      description: 'Remboursement émis dans Stripe (hors application)',
      clawbackId: clawback.id,
      reference,
    });
    return amount;
  });
  if (written <= 0) return 0;

  if (round2(acquiredAmount(reservation) - written) === 0) emitAvailabilityChanged(reservation.conciergeId);
  await recordAudit({
    actorId: null,
    action: 'payment.external_refund',
    targetType: 'reservation',
    targetId: reservation.id,
    metadata: { amount: written, payment_intent: paymentIntentId, clawback_failed: clawback.failed },
  });
  if (clawback.failed) {
    await alertAdmins('Remboursement Stripe : part hôte non reprise', [
      `Un remboursement de ${written} € a été fait dans Stripe pour la réservation ${reservation.id}.`,
      "La part de l'hôte avait déjà été versée et Stripe a refusé de la reprendre : à traiter manuellement.",
    ]);
  }
  return written;
}

export interface ChargebackLike {
  id: string;
  payment_intent: string | { id: string } | null;
  amount: number; // centimes
  status: string;
  reason?: string | null;
}

const intentOf = (d: ChargebackLike) => (typeof d.payment_intent === 'string' ? d.payment_intent : d.payment_intent?.id);

/** Contestation ouverte : la commission encore due sort des lots (`on_hold`), admins alertés. */
export async function holdForChargeback(dispute: ChargebackLike): Promise<void> {
  const pi = intentOf(dispute);
  const reservation = pi ? await findReservation(pi) : null;
  if (!reservation) {
    logger.warn('stripe.dispute_unknown_reservation', { dispute_id: dispute.id, payment_intent: pi ?? null });
    return;
  }
  const c = reservation.commission;
  if (c?.status === 'on_hold') return; // livraison répétée

  const held = c?.status === 'pending';
  if (c && held) {
    await prisma.$transaction(async (tx) => {
      await detachFromUnpaidPayout(tx, c);
      await tx.commission.update({ where: { id: c.id }, data: { status: 'on_hold' } });
    });
  }
  const amount = round2(dispute.amount / 100);
  await recordAudit({
    actorId: null,
    action: 'payment.chargeback_opened',
    targetType: 'reservation',
    targetId: reservation.id,
    metadata: {
      dispute_id: dispute.id,
      amount,
      reason: dispute.reason ?? null,
      commission_held: held,
      commission_status: c?.status ?? null,
    },
  });
  await alertAdmins('Contestation bancaire ouverte', [
    `Le paiement de la réservation ${reservation.id} est contesté auprès de la banque (${amount} €, motif : ${dispute.reason ?? 'non précisé'}).`,
    held
      ? "La commission est gelée : elle ne sera versée à l'hôte qu'à l'issue de la contestation."
      : "La part de l'hôte n'était plus due (déjà versée ou remboursée) : rien n'a été gelé.",
    'Répondez à la contestation dans le tableau de bord Stripe avant son échéance.',
  ]);
}

/** Contestation close : gagnée ⇒ commission dégelée ; perdue ⇒ remboursement écrit (une fois). */
export async function closeChargeback(dispute: ChargebackLike): Promise<void> {
  const pi = intentOf(dispute);
  const reservation = pi ? await findReservation(pi) : null;
  if (!reservation) {
    logger.warn('stripe.dispute_unknown_reservation', { dispute_id: dispute.id, payment_intent: pi ?? null });
    return;
  }
  const c = reservation.commission;

  if (dispute.status !== 'lost') {
    if (c?.status === 'on_hold') await prisma.commission.update({ where: { id: c.id }, data: { status: 'pending' } });
    await recordAudit({
      actorId: null,
      action: 'payment.chargeback_closed',
      targetType: 'reservation',
      targetId: reservation.id,
      metadata: { dispute_id: dispute.id, outcome: dispute.status },
    });
    return;
  }

  const reference = `DISPUTE-${dispute.id}`;
  const wanted = round2(dispute.amount / 100);
  const clawback =
    c?.status === 'paid' ? await tryClawback(reservation, Math.min(wanted, acquiredAmount(reservation))) : null;

  const written = await prisma.$transaction(async (tx) => {
    await lockReservation(tx, reservation.id);
    if ((await refundedInLedger(tx, reservation.id, reference)) > 0) return 0; // déjà écrite
    const fresh = await tx.reservation.findUniqueOrThrow({ where: { id: reservation.id }, include: withCommission });
    if (fresh.commission?.status === 'on_hold') {
      await tx.commission.update({ where: { id: fresh.commission.id }, data: { status: 'pending' } });
      fresh.commission.status = 'pending';
    }
    const amount = round2(Math.min(wanted, acquiredAmount(fresh)));
    if (amount <= 0) return 0;
    await recordRefund(tx, {
      reservation: fresh,
      refund: amount,
      rule: 'prorata',
      cancellation: false,
      description: 'Contestation bancaire perdue',
      clawbackId: clawback?.id ?? null,
      reference,
    });
    return amount;
  });
  if (written <= 0) return;

  if (round2(acquiredAmount(reservation) - written) === 0) emitAvailabilityChanged(reservation.conciergeId);
  await recordAudit({
    actorId: null,
    action: 'payment.chargeback_closed',
    targetType: 'reservation',
    targetId: reservation.id,
    metadata: { dispute_id: dispute.id, outcome: 'lost', amount: written, clawback_failed: clawback?.failed ?? false },
  });
  await alertAdmins('Contestation bancaire perdue', [
    `La contestation du paiement de la réservation ${reservation.id} est perdue : ${written} € ont été repris par la banque et écrits au grand-livre.`,
    clawback?.failed
      ? "La part de l'hôte avait déjà été versée et Stripe a refusé de la reprendre : à traiter manuellement."
      : "La part de l'hôte a été retirée de ce qui lui reste dû (ou reprise sur son virement).",
  ]);
}
