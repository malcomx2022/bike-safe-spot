import type { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';
import { getStripe } from './stripe.js';
import {
  APP_REFUND_METADATA,
  acquiredAmount,
  clawbackOwnerShare,
  detachFromUnpaidPayout,
  lockReservation,
  lockSaleRows,
  recordRefund,
  returnClawback,
  saleRefundWhere,
  OVERSTAY_REF,
  type SaleKind,
  ORPHAN_REFUND_KIND,
} from './refunds.js';
import { overstaySale } from './overstay.js';
import { recordAudit } from './audit.js';
import { logger } from './logger.js';
import { alertAdmins } from './adminAlerts.js';
import { ApiError } from './http.js';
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
 *
 * Un PaymentIntent règle soit une réservation, soit son dépassement (`overstay.ts`) : la
 * vente concernée est retrouvée par l'un ou l'autre identifiant, et seule elle est touchée
 * (commission, statut, écritures `OVS-…` pour le dépassement).
 */

const round2 = (n: number) => Math.round(n * 100) / 100;
const withSales = {
  commission: { include: { payout: true } },
  overstayCommission: { include: { payout: true } },
} as const;
type LedgerDb = Pick<Prisma.TransactionClient, 'ledgerEntry'>;


async function refundedInLedger(db: LedgerDb, reservationId: string, sale: SaleKind, reference?: string) {
  const agg = await db.ledgerEntry.aggregate({
    where: { ...saleRefundWhere(reservationId, sale), ...(reference ? { reference } : {}) },
    _sum: { amount: true },
  });
  return round2(Number(agg._sum.amount ?? 0));
}

/** Reprise de la part hôte quand l'argent est déjà parti : un refus **certain** ne bloque rien
 *  (le remboursement a eu lieu), il est signalé pour traitement manuel. Lot AG : un résultat
 *  inconnu (Stripe ne répond pas, 502) n'est jamais écrit « refusé » — l'erreur remonte, la
 *  transaction est annulée et l'écriture refaite au prochain passage (Stripe relivre le
 *  webhook ; le rattrapage repasse), qui retrouve la reprise si elle a été faite. */
async function tryClawback(
  reservation: Parameters<typeof clawbackOwnerShare>[0],
  amount: number,
): Promise<{ id: string | null; failed: boolean }> {
  try {
    return { id: await clawbackOwnerShare(reservation, amount, 'prorata'), failed: false };
  } catch (err) {
    if (err instanceof ApiError && err.status >= 500) throw err;
    logger.error('stripe.clawback_failed', {
      reservation_id: reservation.id,
      error: err instanceof Error ? err.message : String(err),
    });
    return { id: null, failed: true };
  }
}

const loadReservation = (where: Prisma.ReservationWhereInput, db: Pick<Prisma.TransactionClient, 'reservation'> = prisma) =>
  db.reservation.findFirst({ where, include: withSales });
type ReservationWithSales = NonNullable<Awaited<ReturnType<typeof loadReservation>>>;

/** La vente qu'un PaymentIntent a réglée : la réservation, ou son dépassement. */
interface Sale {
  kind: SaleKind;
  reservation: ReservationWithSales;
  /** Montant et commission de cette vente, au format de `recordRefund`. */
  input: { id: string; totalAmount: Prisma.Decimal | number; commission: ReservationWithSales['commission'] };
}

function saleOf(reservation: ReservationWithSales, kind: SaleKind): Sale {
  return { kind, reservation, input: kind === 'overstay' ? overstaySale(reservation) : reservation };
}

async function findSale(paymentIntentId: string): Promise<Sale | null> {
  const reservation = await loadReservation({
    OR: [{ paymentIntentId }, { overstayPaymentIntentId: paymentIntentId }],
  });
  if (reservation) return saleOf(reservation, reservation.paymentIntentId === paymentIntentId ? 'booking' : 'overstay');
  // Lot A : une période de pass est payée par la facture de l'abonnement ; son PaymentIntent
  // n'est connu que de Stripe, qui donne la facture, et la facture donne la période.
  const invoiceId = await invoiceOfPayment(paymentIntentId);
  const period = invoiceId ? await loadReservation({ stripeInvoiceId: invoiceId }) : null;
  return period ? saleOf(period, 'booking') : null;
}

/** Facture réglée par ce PaymentIntent (abonnement d'un pass), ou null. */
async function invoiceOfPayment(paymentIntentId: string): Promise<string | null> {
  const list = await getStripe()?.invoicePayments?.list({
    payment: { type: 'payment_intent', payment_intent: paymentIntentId },
    limit: 1,
  });
  const invoice = list?.data[0]?.invoice;
  return typeof invoice === 'string' ? invoice : (invoice?.id ?? null);
}

/**
 * Lot A : une commission dont le lot est en cours de virement ne change pas de montant ni de
 * statut — le virement verserait l'ancien montant. Erreur transitoire : le webhook répond 5xx
 * et Stripe rejoue l'événement une fois le virement terminé.
 */
function assertPayoutSettled(c: { payout?: { status: string } | null } | null) {
  if (c?.payout?.status === 'processing') throw new Error('payout_processing: événement Stripe à rejouer après le versement');
}

/**
 * Lot Y : délai avant de rattraper un remboursement de l'application jamais écrit. Pendant ce
 * délai, un nouvel essai de l'application (même état ⇒ même clé d'idempotence) retrouve ce
 * remboursement et l'écrit avec son sens (annulation, litige). Rattrapé plus tôt comme un
 * simple remboursement, il changeait l'état, donc la clé : le nouvel essai en émettait un
 * second. Passé ce délai, le balayage `recoverUnwrittenAppRefunds` l'écrit.
 */
export const APP_REFUND_GRACE_MS = 30 * 60_000;
/** Fenêtre du balayage des remboursements de l'application non écrits. */
export const APP_REFUND_SWEEP_DAYS = 7;

/** Un remboursement sans date (anciennes données) compte comme ancien. */
const pastGrace = (r: { created?: number | null }, now: number) =>
  !r.created || r.created * 1000 <= now - APP_REFUND_GRACE_MS;

/**
 * Lot AE (E2) : un remboursement de l'application est-il déjà au grand-livre ? Cherché par son id
 * Stripe, suffixe de la référence (`RES-xxxxxxxx/re_…`) — par l'index d'expression
 * `ledger_entries_refund_stripe_id_idx`, plutôt qu'un `LIKE '%/re_…'` qui parcourait tous les
 * remboursements à chaque passage.
 */
export async function ledgerRefundWritten(db: Pick<Prisma.TransactionClient, '$queryRaw'>, stripeRefundId: string): Promise<boolean> {
  const rows = await db.$queryRaw<{ n: number }[]>`
    SELECT 1 AS n FROM ledger_entries
    WHERE account = 'refund' AND split_part(reference, '/', 2) = ${stripeRefundId}
    LIMIT 1`;
  return rows.length > 0;
}


/**
 * Lot M : remboursements émis par l'application dont l'id Stripe n'apparaît dans aucune
 * référence du grand-livre de la vente (`RES-xxxxxxxx/re_…`, `appRefundReference`). Ceux
 * d'avant le Lot M n'y portent pas leur id : la borne « total Stripe − total écrit » de
 * l'appelant les neutralise.
 */
async function unwrittenAppRefunds(
  db: LedgerDb,
  sale: Sale,
  appRefunds: { id: string; amount: number }[],
): Promise<number> {
  if (appRefunds.length === 0) return 0;
  const rows = await db.ledgerEntry.findMany({
    where: saleRefundWhere(sale.input.id, sale.kind),
    select: { reference: true },
  });
  const unwritten = appRefunds.filter((r) => !rows.some((row) => row.reference.endsWith(`/${r.id}`)));
  return round2(unwritten.reduce((sum, r) => sum + r.amount, 0) / 100);
}

/** Relit la vente sous verrou, dans la transaction. */
async function freshSale(tx: Prisma.TransactionClient, sale: Sale): Promise<Sale> {
  const reservation = await loadReservation({ id: sale.reservation.id }, tx);
  return saleOf(reservation!, sale.kind);
}

/** Les références d'un dépassement portent le préfixe qui les sépare au grand-livre. */
const refFor = (sale: Sale, ref: string) => (sale.kind === 'overstay' ? `${OVERSTAY_REF}${ref}` : ref);
const what = (sale: Sale) => (sale.kind === 'overstay' ? 'du dépassement de la réservation' : 'de la réservation');

/** Une réservation remboursée en entier libère sa place ; pas un dépassement. */
function releaseIfEmptied(sale: Sale, written: number) {
  if (sale.kind === 'booking' && round2(acquiredAmount(sale.input) - written) === 0) {
    emitAvailabilityChanged(sale.reservation.conciergeId);
  }
}

/**
 * Écrit les remboursements faits dans Stripe et absents du grand-livre. Le montant manquant
 * est borné deux fois : par les remboursements Stripe non émis par l'application — plus,
 * Lot M, ceux de l'application jamais écrits (`unwrittenAppRefunds`) — et par l'écart total
 * Stripe − total écrit (ce qui couvre les remboursements de l'application antérieurs à la
 * marque `APP_REFUND_METADATA`). Retourne le montant écrit.
 *
 * Lot M : tout se décide sous le verrou de la réservation puis de la commission et de son lot
 * (`lockSaleRows`) — y compris la reprise de la part hôte, qui se faisait avant, hors verrou.
 * L'application émet ses remboursements sous ce même verrou : ici, aucun n'est en cours, et
 * un remboursement de l'application absent du grand-livre est donc un remboursement perdu
 * (écriture échouée après l'appel Stripe), à écrire.
 */
export async function syncExternalRefunds(paymentIntentId: string): Promise<number> {
  const stripe = getStripe();
  if (!stripe) return 0;
  const sale = await findSale(paymentIntentId);
  if (!sale) {
    logger.warn('stripe.refund_unknown_reservation', { payment_intent: paymentIntentId });
    return 0;
  }
  const reservation = sale.reservation;

  const refunds = await stripe.refunds.list({ payment_intent: paymentIntentId, limit: 100 });
  const live = refunds.data.filter((r) => r.status === 'succeeded' || r.status === 'pending');
  const euros = (list: typeof live) => round2(list.reduce((s, r) => s + r.amount, 0) / 100);
  const stripeTotal = euros(live);
  const isApp = (r: (typeof live)[number]) => r.metadata?.source === APP_REFUND_METADATA.source;
  const external = euros(live.filter((r) => !isApp(r)));
  // Un paiement orphelin est rendu sans aucune vente écrite : jamais rattrapé ici.
  // Lot Y : un remboursement de l'application trop récent n'est pas encore « perdu ».
  const now = Date.now();
  const appRefunds = live.filter((r) => isApp(r) && r.metadata?.kind !== ORPHAN_REFUND_KIND && pastGrace(r, now));
  const reference = refFor(sale, `STRIPE-${paymentIntentId}`);

  const missing = async (db: LedgerDb, sl: Sale) => {
    const [all, synced, appUnwritten] = await Promise.all([
      refundedInLedger(db, sl.input.id, sl.kind),
      refundedInLedger(db, sl.input.id, sl.kind, reference),
      // Une vente jamais réglée (sans commission) n'a rien à rattraper.
      sl.input.commission ? unwrittenAppRefunds(db, sl, appRefunds) : 0,
    ]);
    return round2(Math.min(external + appUnwritten - synced, stripeTotal - all, acquiredAmount(sl.input)));
  };

  if ((await missing(prisma, sale)) <= 0) return 0;

  let clawback: { id: string | null; failed: boolean } = { id: null, failed: false };
  const written = await prisma.$transaction(
    async (tx) => {
      await lockReservation(tx, reservation.id);
      await lockSaleRows(tx, sale.input.commission?.id);
      const fresh = await freshSale(tx, sale);
      const amount = await missing(tx, fresh);
      if (amount <= 0) return 0;
      assertPayoutSettled(fresh.input.commission);
      clawback = await tryClawback(fresh.input, amount);
      await recordRefund(tx, {
        reservation: fresh.input,
        refund: amount,
        rule: 'prorata',
        cancellation: false,
        description: `Remboursement ${sale.kind === 'overstay' ? 'du dépassement ' : ''}émis dans Stripe (hors application)`,
        clawbackId: clawback.id,
        reference,
        sale: sale.kind,
      });
      return amount;
    },
    // La reprise Stripe se fait sous le verrou : laisser le temps au réseau.
    { maxWait: 10_000, timeout: 60_000 },
  );
  if (written <= 0) return 0;

  releaseIfEmptied(sale, written);
  await recordAudit({
    actorId: null,
    action: 'payment.external_refund',
    targetType: 'reservation',
    targetId: reservation.id,
    metadata: { amount: written, payment_intent: paymentIntentId, sale: sale.kind, clawback_failed: clawback.failed },
  });
  if (clawback.failed) {
    await alertAdmins('Remboursement Stripe : part hôte non reprise', [
      `Un remboursement de ${written} € a été fait dans Stripe pour le paiement ${what(sale)} ${reservation.id}.`,
      "La part de l'hôte avait déjà été versée et Stripe a refusé de la reprendre : à traiter manuellement.",
    ]);
  }
  return written;
}

/**
 * Lot Y : balayage des remboursements émis par l'application et jamais écrits au grand-livre
 * (écriture échouée après l'appel Stripe, sans nouvel essai). Le webhook qui les annonce les
 * laisse au délai de grâce (`APP_REFUND_GRACE_MS`) ; ce passage, dans la tâche des rappels,
 * les écrit ensuite par `syncExternalRefunds`, trace `payment.app_refund_recovered` et alerte
 * les admins. Fenêtre : `APP_REFUND_SWEEP_DAYS` jours. Retourne le nombre de paiements rattrapés.
 */
export async function recoverUnwrittenAppRefunds(now = new Date()): Promise<number> {
  const stripe = getStripe();
  if (!stripe) return 0;
  const since = Math.floor(now.getTime() / 1000) - APP_REFUND_SWEEP_DAYS * 86_400;
  const intents = new Set<string>();
  let startingAfter: string | undefined;
  for (let page = 0; page < 20; page++) {
    const list = await stripe.refunds.list({
      created: { gte: since },
      limit: 100,
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    });
    for (const r of list.data) {
      if (r.metadata?.source !== APP_REFUND_METADATA.source || r.metadata?.kind === ORPHAN_REFUND_KIND) continue;
      if ((r.status !== 'succeeded' && r.status !== 'pending') || !pastGrace(r, now.getTime())) continue;
      const pi = typeof r.payment_intent === 'string' ? r.payment_intent : r.payment_intent?.id;
      if (!pi || intents.has(pi)) continue;
      if (!(await ledgerRefundWritten(prisma, r.id))) intents.add(pi);
    }
    if (!list.has_more || list.data.length === 0) break;
    startingAfter = list.data[list.data.length - 1].id;
  }
  let recovered = 0;
  for (const pi of intents) {
    const amount = await syncExternalRefunds(pi).catch((err) => {
      logger.error('stripe.app_refund_recovery_failed', { payment_intent: pi, error: String(err) });
      return 0;
    });
    if (amount <= 0) continue;
    recovered++;
    await recordAudit({
      actorId: null,
      action: 'payment.app_refund_recovered',
      targetType: 'platform',
      metadata: { amount, payment_intent: pi },
    });
    await alertAdmins("Remboursement de l'application rattrapé", [
      `Un remboursement de ${amount} € émis par l'application pour le paiement ${pi} n'avait pas été écrit.`,
      "Il vient d'être écrit comme un remboursement simple : vérifier s'il s'agissait d'une annulation ou d'un litige.",
    ]);
  }
  return recovered;
}

/**
 * Lot AB : reprises de la part hôte gardées après un remboursement au résultat inconnu
 * (`keepOrGiveBackClawback`, table `pending_clawbacks`), tranchées une fois le délai de grâce
 * passé — dans la tâche des rappels, **après** `recoverUnwrittenAppRefunds` :
 *
 * - un remboursement écrit l'a prise (son id figure au grand-livre) ⇒ `used` ;
 * - déjà rendue (reprise d'un état devenu différent, Lot Q) ⇒ `returned` ;
 * - un remboursement de l'application existe chez Stripe sans être écrit ⇒ laissée en attente
 *   (le rattrapage l'écrira et la prendra) : jamais rendue tant que le cycliste a pu être remboursé ;
 * - sinon le remboursement n'a pas eu lieu ⇒ rendue à l'hôte (`returnClawback`), tracé
 *   `payment.clawback_returned`. Un retour refusé par Stripe alerte une fois, puis réessaie.
 *
 * Sous les verrous de la réservation puis de la vente, comme tout remboursement.
 */
export async function resolvePendingClawbacks(now = new Date()): Promise<{ used: number; returned: number; waiting: number }> {
  const result = { used: 0, returned: 0, waiting: 0 };
  const stripe = getStripe();
  if (!stripe) return result;
  const due = await prisma.pendingClawback.findMany({
    where: { status: 'pending', createdAt: { lte: new Date(now.getTime() - APP_REFUND_GRACE_MS) } },
    orderBy: { createdAt: 'asc' },
    take: 100,
  });
  for (const row of due) {
    let outcome: 'used' | 'returned' | 'waiting' | 'failed';
    try {
      outcome = await prisma.$transaction(
        async (tx) => {
          await lockReservation(tx, row.reservationId);
          await lockSaleRows(tx, row.commissionId);
          const fresh = await tx.pendingClawback.findUniqueOrThrow({ where: { id: row.id } });
          if (fresh.status !== 'pending') return 'used';
          const done = (status: 'used' | 'returned') =>
            tx.pendingClawback.update({ where: { id: row.id }, data: { status, resolvedAt: now } }).then(() => status);

          // La description d'un remboursement écrit porte l'id de sa reprise (`recordRefund`).
          if ((await tx.ledgerEntry.count({ where: { account: 'refund', description: { contains: row.reversalId } } })) > 0) {
            return done('used');
          }
          const reversals = await stripe.transfers.listReversals(row.transferId, { limit: 100 });
          const reversal = reversals.data.find((r) => r.id === row.reversalId);
          if (reversal?.metadata?.returned) return done('returned');

          const reservation = await tx.reservation.findUniqueOrThrow({
            where: { id: row.reservationId },
            select: { paymentIntentId: true, overstayPaymentIntentId: true },
          });
          const pi = row.sale === 'overstay' ? reservation.overstayPaymentIntentId : reservation.paymentIntentId;
          if (pi) {
            const refunds = await stripe.refunds.list({ payment_intent: pi, limit: 100 });
            for (const r of refunds.data) {
              if (r.metadata?.source !== APP_REFUND_METADATA.source || r.metadata?.kind === ORPHAN_REFUND_KIND) continue;
              if (r.status !== 'succeeded' && r.status !== 'pending') continue;
              if (!(await ledgerRefundWritten(tx, r.id))) return 'waiting';
            }
          }

          const commission = await tx.commission.findUniqueOrThrow({ where: { id: row.commissionId }, select: { ownerId: true } });
          const transfer = await returnClawback({
            transferId: row.transferId,
            id: row.reversalId,
            amount: Math.round(Number(row.amount) * 100),
            ownerId: commission.ownerId,
          });
          await recordAudit({
            actorId: null,
            action: 'payment.clawback_returned',
            targetType: 'reservation',
            targetId: row.reservationId,
            metadata: { reversal: row.reversalId, transfer, amount: Number(row.amount), reason: 'refund_not_made' },
          });
          return done('returned');
        },
        { maxWait: 10_000, timeout: 60_000 },
      );
    } catch (err) {
      outcome = 'failed';
      logger.error('payment.pending_clawback_failed', {
        reservation_id: row.reservationId,
        reversal: row.reversalId,
        error: err instanceof Error ? err.message : String(err),
      });
      const claimed = await prisma.pendingClawback.updateMany({ where: { id: row.id, alertedAt: null }, data: { alertedAt: now } });
      if (claimed.count > 0) {
        await recordAudit({
          actorId: null,
          action: 'payment.clawback_unreturned',
          targetType: 'reservation',
          targetId: row.reservationId,
          metadata: { reversal: row.reversalId, amount: Number(row.amount) },
        });
        await alertAdmins("Reprise de la part de l'hôte non tranchée", [
          `Une reprise de ${Number(row.amount).toFixed(2)} € (${row.reversalId}) a été gardée après un remboursement au résultat inconnu (réservation ${row.reservationId}).`,
          "Elle n'a pas pu être vérifiée ou rendue à l'hôte : nouvel essai à chaque passage, à vérifier dans Stripe.",
        ]);
      }
    }
    if (outcome !== 'failed') result[outcome]++;
  }
  return result;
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
  const sale = pi ? await findSale(pi) : null;
  if (!sale) {
    logger.warn('stripe.dispute_unknown_reservation', { dispute_id: dispute.id, payment_intent: pi ?? null });
    return;
  }
  const reservation = sale.reservation;
  const c = sale.input.commission;
  if (c?.status === 'on_hold') return; // livraison répétée

  const held = c?.status === 'pending';
  if (c && held) {
    await prisma.$transaction(async (tx) => {
      await lockReservation(tx, reservation.id);
      await lockSaleRows(tx, c.id);
      const fc = (await freshSale(tx, sale)).input.commission;
      if (!fc || fc.status !== 'pending') return;
      assertPayoutSettled(fc);
      await detachFromUnpaidPayout(tx, fc);
      await tx.commission.update({ where: { id: fc.id }, data: { status: 'on_hold' } });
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
      sale: sale.kind,
      reason: dispute.reason ?? null,
      commission_held: held,
      commission_status: c?.status ?? null,
    },
  });
  await alertAdmins('Contestation bancaire ouverte', [
    `Le paiement ${what(sale)} ${reservation.id} est contesté auprès de la banque (${amount} €, motif : ${dispute.reason ?? 'non précisé'}).`,
    held
      ? "La commission est gelée : elle ne sera versée à l'hôte qu'à l'issue de la contestation."
      : "La part de l'hôte n'était plus due (déjà versée ou remboursée) : rien n'a été gelé.",
    'Répondez à la contestation dans le tableau de bord Stripe avant son échéance.',
  ]);
}

/** Contestation close : gagnée ⇒ commission dégelée ; perdue ⇒ remboursement écrit (une fois). */
export async function closeChargeback(dispute: ChargebackLike): Promise<void> {
  const pi = intentOf(dispute);
  const sale = pi ? await findSale(pi) : null;
  if (!sale) {
    logger.warn('stripe.dispute_unknown_reservation', { dispute_id: dispute.id, payment_intent: pi ?? null });
    return;
  }
  const reservation = sale.reservation;
  const c = sale.input.commission;

  if (dispute.status !== 'lost') {
    // Lot AC (M6) : dégel sous les verrous de la vente et seulement depuis `on_hold` — une
    // commission remboursée entre-temps (`refunded`) ne redevient jamais versable.
    if (c?.status === 'on_hold') {
      await prisma.$transaction(async (tx) => {
        await lockReservation(tx, reservation.id);
        await lockSaleRows(tx, c.id);
        await tx.commission.updateMany({ where: { id: c.id, status: 'on_hold' }, data: { status: 'pending' } });
      });
    }
    await recordAudit({
      actorId: null,
      action: 'payment.chargeback_closed',
      targetType: 'reservation',
      targetId: reservation.id,
      metadata: { dispute_id: dispute.id, outcome: dispute.status, sale: sale.kind },
    });
    return;
  }

  const reference = refFor(sale, `DISPUTE-${dispute.id}`);
  const wanted = round2(dispute.amount / 100);

  // Lot Q : la reprise de la part hôte se décide sous le verrou, **après** la garde « déjà
  // écrite » — comme `syncExternalRefunds` (Lot M). Avant, elle partait hors verrou : une
  // contestation perdue en partie, relivrée par Stripe, reprenait une seconde fois la part
  // de l'hôte (le reste acquis avait changé, donc la clé d'idempotence aussi).
  let clawback: { id: string | null; failed: boolean } | null = null;
  const outcome = await prisma.$transaction(
    async (tx) => {
      await lockReservation(tx, reservation.id);
      await lockSaleRows(tx, c?.id);
      if ((await refundedInLedger(tx, reservation.id, sale.kind, reference)) > 0) return { written: 0, unbacked: false }; // déjà écrite
      const fresh = await freshSale(tx, sale);
      const fc = fresh.input.commission;
      assertPayoutSettled(fc);
      if (fc?.status === 'on_hold') {
        await tx.commission.update({ where: { id: fc.id }, data: { status: 'pending' } });
        fc.status = 'pending';
      }
      const amount = round2(Math.min(wanted, acquiredAmount(fresh.input)));
      // Rien d'acquis (vente déjà remboursée en entier) : la banque a pourtant repris l'argent.
      if (amount <= 0) return { written: 0, unbacked: wanted > 0 };
      if (fc?.status === 'paid') clawback = await tryClawback(fresh.input, amount);
      await recordRefund(tx, {
        reservation: fresh.input,
        refund: amount,
        rule: 'prorata',
        cancellation: false,
        description: `Contestation bancaire perdue${sale.kind === 'overstay' ? ' (dépassement)' : ''}`,
        clawbackId: clawback?.id ?? null,
        reference,
        sale: sale.kind,
      });
      return { written: amount, unbacked: false };
    },
    // La reprise Stripe se fait sous le verrou : laisser le temps au réseau.
    { maxWait: 10_000, timeout: 60_000 },
  );
  const written = outcome.written;
  if (outcome.unbacked) {
    // Lot Q : aucune écriture (rien ne reste payé sur cette vente), mais une perte réelle —
    // signalée une fois par contestation (Stripe peut relivrer l'événement).
    const known = await prisma.auditLog.findFirst({
      where: { action: 'payment.chargeback_closed', targetId: reservation.id, metadata: { path: ['dispute_id'], equals: dispute.id } },
      select: { id: true },
    });
    if (known) return;
    await recordAudit({
      actorId: null,
      action: 'payment.chargeback_closed',
      targetType: 'reservation',
      targetId: reservation.id,
      metadata: { dispute_id: dispute.id, outcome: 'lost', sale: sale.kind, amount: 0, unbacked_amount: wanted },
    });
    await alertAdmins('Contestation bancaire perdue sur un paiement déjà remboursé', [
      `La contestation du paiement ${what(sale)} ${reservation.id} est perdue (${wanted} €), alors que ce paiement avait déjà été remboursé en entier.`,
      "Rien n'a été écrit au grand-livre : la banque a repris une somme déjà rendue. Contestez-la auprès de Stripe ou passez la perte à la main.",
    ]);
    return;
  }
  if (written <= 0) return;
  const cb = clawback as { id: string | null; failed: boolean } | null;

  releaseIfEmptied(sale, written);
  await recordAudit({
    actorId: null,
    action: 'payment.chargeback_closed',
    targetType: 'reservation',
    targetId: reservation.id,
    metadata: { dispute_id: dispute.id, outcome: 'lost', sale: sale.kind, amount: written, clawback_failed: cb?.failed ?? false },
  });
  await alertAdmins('Contestation bancaire perdue', [
    `La contestation du paiement ${what(sale)} ${reservation.id} est perdue : ${written} € ont été repris par la banque et écrits au grand-livre.`,
    cb?.failed
      ? "La part de l'hôte avait déjà été versée et Stripe a refusé de la reprendre : à traiter manuellement."
      : "La part de l'hôte a été retirée de ce qui lui reste dû (ou reprise sur son virement).",
  ]);
}

/**
 * Lot A : un paiement abouti sur une réservation annulée avant d'avoir été réglée (paiement
 * asynchrone, autre onglet) n'a plus de service en face. Aucune vente n'ayant été écrite, il
 * est rendu en entier, sans écriture au grand-livre, et les admins sont prévenus. Une
 * réservation déjà réglée une fois (commission présente) n'est jamais remboursée ici.
 * Retourne true si un remboursement a été émis.
 */
export async function refundOrphanPayment(intent: { id: string; amount_received?: number | null }, reservationId: string) {
  const stripe = getStripe();
  if (!stripe || !intent.amount_received) return false;
  const reservation = await prisma.reservation.findUnique({ where: { id: reservationId }, include: { commission: true } });
  if (!reservation || reservation.status !== 'cancelled' || reservation.commission || reservation.passId) return false;
  await stripe.refunds.create(
    { payment_intent: intent.id, amount: intent.amount_received, metadata: { ...APP_REFUND_METADATA, kind: ORPHAN_REFUND_KIND } },
    { idempotencyKey: `orphan_${intent.id}` },
  );
  const amount = round2(intent.amount_received / 100);
  await recordAudit({
    actorId: null,
    action: 'payment.orphan_refund',
    targetType: 'reservation',
    targetId: reservation.id,
    metadata: { payment_intent: intent.id, amount },
  });
  await alertAdmins('Paiement reçu sur une réservation annulée : remboursé', [
    `Un paiement de ${amount} € a abouti sur la réservation ${reservation.id}, annulée avant son règlement.`,
    'Il a été remboursé en entier au cycliste ; aucune écriture comptable n’était à faire.',
  ]);
  return true;
}

/**
 * Lot Y : un paiement de dépassement abouti alors que le dépassement n'est plus dû (abandonné
 * par l'hôte ou prescrit — `overstay_status = waived`) n'a aucune vente à régler. Il est rendu
 * en entier, comme `refundOrphanPayment` (marque `kind: 'orphan'`, jamais rattrapé), tracé
 * `payment.orphan_refund` (`sale: 'overstay'`) et signalé aux admins. Un dépassement réglé par
 * ce même paiement n'est jamais visé. Retourne true si le paiement a été rendu.
 */
export async function refundOrphanOverstayPayment(
  intent: { id: string; amount_received?: number | null },
  reservationId: string,
) {
  const stripe = getStripe();
  if (!stripe || !intent.amount_received) return false;
  const reservation = await prisma.reservation.findUnique({
    where: { id: reservationId },
    select: { id: true, overstayStatus: true, overstayCommission: { select: { id: true } } },
  });
  if (!reservation || reservation.overstayStatus !== 'waived' || reservation.overstayCommission) return false;
  await stripe.refunds.create(
    { payment_intent: intent.id, amount: intent.amount_received, metadata: { ...APP_REFUND_METADATA, kind: ORPHAN_REFUND_KIND } },
    { idempotencyKey: `orphan_${intent.id}` },
  );
  const amount = round2(intent.amount_received / 100);
  const already = await prisma.auditLog.count({
    where: { action: 'payment.orphan_refund', targetId: reservation.id, metadata: { path: ['payment_intent'], equals: intent.id } },
  });
  if (already > 0) return true;
  await recordAudit({
    actorId: null,
    action: 'payment.orphan_refund',
    targetType: 'reservation',
    targetId: reservation.id,
    metadata: { payment_intent: intent.id, amount, sale: 'overstay' },
  });
  await alertAdmins('Paiement reçu sur un dépassement abandonné : remboursé', [
    `Un paiement de ${amount} € a abouti sur le dépassement de la réservation ${reservation.id}, abandonné ou prescrit.`,
    'Il a été remboursé en entier au cycliste ; aucune écriture comptable n’était à faire.',
  ]);
  return true;
}

/**
 * Lot Y : un remboursement que Stripe n'a pas pu mener à bien (`refund.failed`, ou
 * `charge.refund.updated` au statut `failed` — carte fermée, compte clos) a pourtant été écrit
 * au grand-livre : le cycliste n'a rien reçu. Aucune contre-passation automatique (le geste à
 * faire dépend du cas) : trace `payment.refund_failed` une seule fois par remboursement et
 * alerte les admins. Retourne true à la première prise en compte.
 */
export async function onRefundFailed(refund: {
  id: string;
  amount: number;
  status?: string | null;
  failure_reason?: string | null;
  payment_intent?: string | { id: string } | null;
  metadata?: Record<string, string> | null;
}): Promise<boolean> {
  if (refund.status !== 'failed') return false;
  const already = await prisma.auditLog.count({
    where: { action: 'payment.refund_failed', metadata: { path: ['refund_id'], equals: refund.id } },
  });
  if (already > 0) return false;
  const pi = typeof refund.payment_intent === 'string' ? refund.payment_intent : (refund.payment_intent?.id ?? null);
  const sale = pi ? await findSale(pi) : null;
  const amount = round2(refund.amount / 100);
  await recordAudit({
    actorId: null,
    action: 'payment.refund_failed',
    targetType: 'reservation',
    targetId: sale?.reservation.id ?? null,
    metadata: {
      refund_id: refund.id,
      payment_intent: pi,
      amount,
      failure_reason: refund.failure_reason ?? null,
      from_app: refund.metadata?.source === APP_REFUND_METADATA.source,
    },
  });
  await alertAdmins('Remboursement refusé par la banque', [
    `Le remboursement ${refund.id} de ${amount} € ${sale ? `(réservation ${sale.reservation.id})` : `(paiement ${pi ?? 'inconnu'})`} a échoué chez Stripe${refund.failure_reason ? ` : ${refund.failure_reason}` : ''}.`,
    "Il figure au grand-livre mais le cycliste n'a rien reçu : le rembourser autrement ou contre-passer l'écriture.",
  ]);
  return true;
}

/**
 * Lot F (F3) : une facture de pass payée alors que le pass est déjà résilié ou expiré (pour
 * une période qui dépasse ce qu'il couvrait) ne donne aucun accès. Rien n'est écrit (ni
 * réservation-période, ni vente) : le paiement est rendu en entier au cycliste, tracé et
 * signalé aux admins. Rejouable : remboursement idempotent par facture, une seule trace.
 * Retourne true si la facture a été traitée ici.
 */
export async function refundOrphanPassInvoice(
  invoice: { id: string; amount_paid: number },
  passId: string,
): Promise<boolean> {
  if (
    await prisma.auditLog.findFirst({
      where: {
        action: 'pass.orphan_refund',
        targetType: 'pass',
        targetId: passId,
        metadata: { path: ['invoice_id'], equals: invoice.id },
      },
      select: { id: true },
    })
  ) {
    return true;
  }
  const amount = round2(invoice.amount_paid / 100);
  const stripe = getStripe();
  let paymentIntent: string | null = null;
  if (stripe && invoice.amount_paid > 0) {
    const list = await stripe.invoicePayments.list({ invoice: invoice.id, limit: 1 });
    const pi = list.data[0]?.payment?.payment_intent;
    paymentIntent = typeof pi === 'string' ? pi : (pi?.id ?? null);
    if (!paymentIntent) {
      // Erreur transitoire : le webhook répond 5xx et Stripe rejoue l'événement.
      throw new Error(`pass_orphan_invoice_without_payment: ${invoice.id}`);
    }
    await stripe.refunds.create(
      { payment_intent: paymentIntent, amount: invoice.amount_paid, metadata: { ...APP_REFUND_METADATA, kind: ORPHAN_REFUND_KIND } },
      { idempotencyKey: `pass_orphan_${invoice.id}` },
    );
  }
  await recordAudit({
    actorId: null,
    action: 'pass.orphan_refund',
    targetType: 'pass',
    targetId: passId,
    metadata: { invoice_id: invoice.id, payment_intent: paymentIntent, amount },
  });
  await alertAdmins('Facture de pass payée après résiliation : remboursée', [
    `Une facture de ${amount} € a été payée pour le pass ${passId}, déjà résilié ou expiré.`,
    paymentIntent
      ? 'Elle a été remboursée en entier au cycliste ; aucune période ni écriture comptable n’a été créée.'
      : 'Aucun paiement Stripe à rendre (mode simulé) ; aucune période ni écriture comptable n’a été créée.',
  ]);
  return true;
}
