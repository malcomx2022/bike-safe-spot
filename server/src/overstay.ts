import { prisma } from './prisma.js';
import { ApiError } from './http.js';
import { env } from './env.js';
import type { Prisma } from '@prisma/client';
import { commissionTerms, recordSale } from './settlement.js';
import {
  APP_REFUND_METADATA,
  acquiredAmount,
  assertRefundable,
  clawbackOwnerShare,
  recordRefund,
  saleRefundWhere,
} from './refunds.js';
import { getStripe } from './stripe.js';
import { sendEmail, overstayEmailHtml } from './email.js';
import { sendPushToUser } from './push.js';
import { generateReceiptPdf, type ReceiptData } from './pdf.js';
import { logger } from './logger.js';

/** Tolérance après l'heure de fin : en deçà, aucun dépassement n'est dû. */
export const OVERSTAY_GRACE_MINUTES = 15;
const HOUR_MS = 3_600_000;
const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Dépassement dû au check-out (docs/business/DECISIONS_JURIDIQUES.md §3.4) :
 * - rien pendant les 15 premières minutes ;
 * - ensuite, chaque heure entamée depuis l'heure de fin, au tarif horaire du site ;
 * - plafonné à un jour (réservation de 24 h au plus) ou à sept jours au-delà, au tarif
 *   journalier : un retard ne coûte jamais plus que la prolongation qu'il remplace.
 */
export function overstayCharge(
  r: { startDate: Date; endDate: Date },
  now: Date,
  rates: { hourly: number; daily: number },
): { hours: number; amount: number } {
  const late = now.getTime() - r.endDate.getTime();
  if (late <= OVERSTAY_GRACE_MINUTES * 60_000) return { hours: 0, amount: 0 };
  const hours = Math.ceil(late / HOUR_MS);
  const booked = (r.endDate.getTime() - r.startDate.getTime()) / HOUR_MS;
  const cap = (booked <= 24 ? 1 : 7) * rates.daily;
  const amount = hours * rates.hourly;
  return { hours, amount: round2(cap > 0 ? Math.min(amount, cap) : amount) };
}

const overstayInclude = { concierge: true, cyclist: { include: { profile: true } } } as const;

/**
 * La vente du dépassement vue par `recordRefund` / `stripeSync` : son montant et sa
 * commission, à la place de ceux de la réservation.
 */
export function overstaySale<C extends Parameters<typeof acquiredAmount>[0]['commission']>(r: {
  id: string;
  overstayAmount: Prisma.Decimal | number | null;
  overstayCommission: C;
}): { id: string; totalAmount: number; commission: C } {
  return { id: r.id, totalAmount: Number(r.overstayAmount ?? 0), commission: r.overstayCommission };
}

/** Un dépassement encaissé, pas encore entièrement rendu. */
export const OVERSTAY_REFUNDABLE = ['paid', 'partially_refunded'];

/** Ce qui a déjà été rendu au cycliste sur son dépassement (grand-livre). */
export async function overstayRefunded(reservationId: string): Promise<number> {
  const agg = await prisma.ledgerEntry.aggregate({ where: saleRefundWhere(reservationId, 'overstay'), _sum: { amount: true } });
  return round2(Number(agg._sum.amount ?? 0));
}

/**
 * Remboursement (total ou partiel) d'un dépassement encaissé, par un admin : erreur de
 * constat, geste commercial après paiement. Même ordre que pour une réservation — garde du
 * lot en cours, reprise de la part hôte déjà versée, remboursement Stripe, puis l'écriture
 * unique `recordRefund` (`sale: 'overstay'`). La réservation elle-même ne change pas.
 *
 * Deux demandes simultanées : la clé d'idempotence Stripe dérive de l'état (reste acquis,
 * montant), donc elles retombent sur le même remboursement, et le verrou par réservation ne
 * laisse écrire que la première ; la seconde reçoit 409.
 */
export async function refundOverstay(reservationId: string, amount: number | undefined) {
  const include = { overstayCommission: { include: { payout: true } } } as const;
  const r = await prisma.reservation.findUnique({ where: { id: reservationId }, include });
  if (!r) throw new ApiError(404, 'Réservation introuvable');
  if (!OVERSTAY_REFUNDABLE.includes(r.overstayStatus ?? '')) {
    throw new ApiError(409, 'Aucun dépassement encaissé à rembourser');
  }
  const sale = overstaySale(r);
  assertRefundable(sale);
  const acquired = acquiredAmount(sale);
  const refund = round2(amount ?? acquired);
  if (refund <= 0 || refund > acquired + 0.001) {
    throw new ApiError(400, `Le remboursement doit être compris entre 0,01 et ${acquired.toFixed(2)} €`);
  }

  const clawbackId = await clawbackOwnerShare(sale, refund, 'prorata');
  const stripe = getStripe();
  const cents = (n: number) => Math.round(n * 100);
  if (stripe && r.overstayPaymentIntentId) {
    try {
      await stripe.refunds.create(
        { payment_intent: r.overstayPaymentIntentId, amount: cents(refund), metadata: APP_REFUND_METADATA },
        { idempotencyKey: `overstay_refund_${r.id}_${cents(acquired)}_${cents(refund)}` },
      );
    } catch {
      throw new ApiError(502, 'Le remboursement Stripe a échoué');
    }
  }

  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${r.id}))`;
    const fresh = await tx.reservation.findUniqueOrThrow({ where: { id: r.id }, include });
    const freshSale = overstaySale(fresh);
    if (acquiredAmount(freshSale) !== acquired) {
      throw new ApiError(409, 'Ce dépassement vient d\'être remboursé : rechargez avant de recommencer');
    }
    await recordRefund(tx, {
      reservation: freshSale,
      refund,
      rule: 'prorata',
      cancellation: false,
      description: 'Remboursement du dépassement',
      clawbackId,
      sale: 'overstay',
    });
  });
  const updated = await prisma.reservation.findUniqueOrThrow({ where: { id: r.id }, include: overstayInclude });
  await notifyOverstay(updated, 'refunded', { amount: refund });
  return { reservation: updated, refund };
}

/** Relances d'un dépassement impayé : jours écoulés depuis le check-out, puis plus rien. */
export const OVERSTAY_REMINDER_DAYS = [3, 10] as const;
const DAY_MS = 86_400_000;

/**
 * Relance par email et push les dépassements encore dus aux échéances prévues. Chaque
 * relance est une prise atomique (`overstay_reminders` n → n+1) : deux passages simultanés
 * n'en envoient jamais deux. Après la dernière, le dépassement reste dû et visible des
 * admins ; aucune autre mesure n'est prise (ni blocage du compte, ni majoration).
 */
export async function sendOverstayReminders(now: Date = new Date()): Promise<number> {
  const due = await prisma.reservation.findMany({
    where: {
      overstayStatus: 'pending',
      OR: OVERSTAY_REMINDER_DAYS.map((days, sent) => ({
        overstayReminders: sent,
        overstayDueAt: { lte: new Date(now.getTime() - days * DAY_MS) },
      })),
    },
    include: overstayInclude,
    orderBy: { overstayDueAt: 'asc' },
    take: 200,
  });
  let sent = 0;
  for (const r of due) {
    const claim = await prisma.reservation.updateMany({
      where: { id: r.id, overstayStatus: 'pending', overstayReminders: r.overstayReminders },
      data: { overstayReminders: r.overstayReminders + 1, overstayRemindedAt: now },
    });
    if (claim.count === 0) continue;
    await notifyOverstay(r, 'reminder', { final: r.overstayReminders + 1 === OVERSTAY_REMINDER_DAYS.length });
    sent += 1;
  }
  return sent;
}

const fmtMoney = (n: number) =>
  new Intl.NumberFormat('fr-FR', { style: 'currency', currency: env.stripeCurrency.toUpperCase() }).format(n);

/** Reçu du dépassement : document distinct de celui de la réservation (numéro suffixé `-D`). */
export function overstayReceiptData(reservation: {
  id: string;
  endDate: Date;
  overstayAmount: unknown;
  overstayHours: number | null;
  overstayPaidAt: Date | null;
  concierge: { name: string; address: string | null; postalCode: string | null; city: string | null };
  cyclist?: { email: string; profile?: { fullName: string | null; email: string | null } | null } | null;
}, refunded = 0): ReceiptData {
  const profile = reservation.cyclist?.profile;
  const c = reservation.concierge;
  const paidAt = reservation.overstayPaidAt ?? new Date();
  return {
    reservationId: `${reservation.id}-D`,
    issuedAt: new Date(),
    customerName: profile?.fullName ?? '',
    customerEmail: profile?.email ?? reservation.cyclist?.email ?? '',
    conciergeName: c.name,
    conciergeAddress: [c.address, c.postalCode, c.city].filter(Boolean).join(', '),
    startDate: new Date(reservation.endDate),
    endDate: paidAt,
    total: Number(reservation.overstayAmount ?? 0),
    currency: env.stripeCurrency,
    refunded,
    label: `Dépassement de l'heure de fin — ${reservation.overstayHours ?? 0} h facturée(s)`,
  };
}

/**
 * Encaisse le dépassement d'une réservation : `pending → paid` (claim atomique, un seul
 * gagnant entre /confirm et le webhook) et, dans la même transaction, la vente par
 * `recordSale` (commission + grand-livre). Rejouable : un dépassement déjà réglé est rendu
 * tel quel, sans seconde écriture.
 */
export async function settleOverstay(reservationId: string) {
  const terms = await commissionTerms();
  const won = await prisma.$transaction(async (tx) => {
    const claim = await tx.reservation.updateMany({
      where: { id: reservationId, overstayStatus: 'pending' },
      data: { overstayStatus: 'paid', overstayPaidAt: new Date() },
    });
    if (claim.count === 0) return false;
    const r = await tx.reservation.findUniqueOrThrow({ where: { id: reservationId }, include: { concierge: true } });
    await recordSale(tx, {
      reservationId,
      ownerId: r.concierge.ownerId,
      total: Number(r.overstayAmount ?? 0),
      terms,
      description: 'Paiement dépassement',
      kind: 'overstay',
    });
    return true;
  });
  const reservation = await prisma.reservation.findUnique({ where: { id: reservationId }, include: overstayInclude });
  if (!reservation) throw new ApiError(404, 'Réservation introuvable');
  if (!won) {
    if (reservation.overstayStatus === 'paid') return reservation;
    throw new ApiError(409, 'Aucun dépassement à régler pour cette réservation');
  }
  await notifyOverstay(reservation, 'paid');
  return reservation;
}

type OverstayNotice = 'due' | 'paid' | 'waived' | 'reminder' | 'refunded';

/** Prévient le cycliste (email + push), best-effort : n'empêche jamais le check-out ni le règlement. */
export async function notifyOverstay(
  reservation: Parameters<typeof overstayReceiptData>[0] & { cyclistId: string },
  kind: OverstayNotice,
  opts: { amount?: number; final?: boolean } = {},
) {
  try {
    const data = overstayReceiptData(reservation);
    const amount = fmtMoney(opts.amount ?? data.total);
    const site = data.conciergeName;
    if (data.customerEmail) {
      const subject: Record<OverstayNotice, string> = {
        due: `Dépassement à régler — ${site}`,
        paid: 'Votre reçu de dépassement BikeConciergerie',
        waived: `Dépassement annulé — ${site}`,
        reminder: `${opts.final ? 'Dernier rappel' : 'Rappel'} — dépassement à régler (${site})`,
        refunded: `Dépassement remboursé — ${site}`,
      };
      await sendEmail({
        to: data.customerEmail,
        subject: subject[kind],
        html: overstayEmailHtml({
          customerName: data.customerName,
          conciergeName: site,
          hours: reservation.overstayHours ?? 0,
          amount,
          kind,
          final: opts.final,
          payUrl: `${env.appUrl}/payments`,
        }),
        ...(kind === 'paid'
          ? { attachments: [{ filename: `recu-depassement-${reservation.id}.pdf`, content: await generateReceiptPdf(data) }] }
          : {}),
      });
    }
    const push: Partial<Record<OverstayNotice, { title: string; body: string }>> = {
      due: { title: 'Dépassement à régler', body: `Vous avez récupéré votre vélo après l'heure de fin à ${site} : ${amount} à régler.` },
      paid: { title: 'Dépassement réglé', body: `Votre dépassement à ${site} est réglé (${amount}).` },
      reminder: { title: 'Dépassement à régler', body: `Votre dépassement à ${site} (${amount}) reste à régler.` },
      refunded: { title: 'Dépassement remboursé', body: `${amount} vous sont remboursés pour votre dépassement à ${site}.` },
    };
    const p = push[kind];
    if (p) await sendPushToUser(reservation.cyclistId, { ...p, url: '/payments' });
  } catch (err) {
    logger.warn('overstay.notify_failed', {
      reservation_id: reservation.id,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
