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
  keepOrGiveBackClawback,
  REFUND_OUTCOME_UNKNOWN,
  REFUND_OUTCOME_UNKNOWN_MESSAGE,
  lockReservation,
  lockSaleRows,
  recordRefund,
  saleRefundWhere,
} from './refunds.js';
import { getStripe } from './stripe.js';
import { sendEmail, overstayEmailHtml } from './email.js';
import { sendPushToUser } from './push.js';
import { generateReceiptPdf, type ReceiptData } from './pdf.js';
import { logger } from './logger.js';
import { acceptedSanctions } from './terms.js';
import { recordAudit } from './audit.js';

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
 * Lot M : tout se fait sous le verrou de la réservation, puis de la commission et de son lot
 * (`lockSaleRows`), dans une seule transaction — relecture, garde, reprise, remboursement
 * Stripe, écriture. Deux demandes simultanées sont servies l'une après l'autre, la seconde
 * sur l'état laissé par la première : jamais un remboursement Stripe émis puis refusé à
 * l'écriture (avant, l'appel Stripe se faisait hors verrou et le second restait non écrit).
 */
export async function refundOverstay(reservationId: string, amount: number | undefined) {
  const include = { overstayCommission: { include: { payout: true } } } as const;
  const out = await prisma.$transaction(
    async (tx) => {
      await lockReservation(tx, reservationId);
      const first = await tx.reservation.findUnique({ where: { id: reservationId }, include });
      if (!first) throw new ApiError(404, 'Réservation introuvable');
      await lockSaleRows(tx, first.overstayCommission?.id);
      const r = await tx.reservation.findUniqueOrThrow({ where: { id: reservationId }, include });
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

      const stripe = getStripe();
      if (stripe && !r.overstayPaymentIntentId) {
        // Lot T : comme pour une réservation, jamais « remboursé » au seul grand-livre avec
        // Stripe actif — et vérifié avant la reprise de la part de l'hôte.
        throw new ApiError(409, 'Aucun paiement Stripe connu pour ce dépassement : remboursement à traiter manuellement');
      }
      const clawbackId = await clawbackOwnerShare(sale, refund, 'prorata');
      const cents = (n: number) => Math.round(n * 100);
      let stripeRefundId: string | null = null;
      if (stripe && r.overstayPaymentIntentId) {
        try {
          const created = await stripe.refunds.create(
            { payment_intent: r.overstayPaymentIntentId, amount: cents(refund), metadata: APP_REFUND_METADATA },
            { idempotencyKey: `overstay_refund_${r.id}_${cents(acquired)}_${cents(refund)}` },
          );
          stripeRefundId = created?.id ?? null;
        } catch (err) {
          // Lot T : sur un refus certain, la reprise de la part hôte est rendue (Lot Q) ; Lot AB :
          // sur un résultat inconnu, elle est gardée et inscrite, la transaction validée.
          await keepOrGiveBackClawback(tx, err, { reservationId: r.id, sale: 'overstay', input: sale, refund, rule: 'prorata', clawbackId });
          return REFUND_OUTCOME_UNKNOWN;
        }
      }
      await recordRefund(tx, {
        reservation: sale,
        refund,
        rule: 'prorata',
        cancellation: false,
        description: 'Remboursement du dépassement',
        clawbackId,
        stripeRefundId,
        sale: 'overstay',
      });
      return { r, refund };
    },
    // L'appel Stripe se fait sous le verrou : laisser le temps au réseau.
    { maxWait: 10_000, timeout: 60_000 },
  );
  if (out === REFUND_OUTCOME_UNKNOWN) throw new ApiError(502, REFUND_OUTCOME_UNKNOWN_MESSAGE);
  const { r, refund } = out;
  const updated = await prisma.reservation.findUniqueOrThrow({ where: { id: r.id }, include: overstayInclude });
  await notifyOverstay(updated, 'refunded', { amount: refund });
  return { reservation: updated, refund };
}

/** Relances d'un dépassement impayé : jours écoulés depuis le check-out, puis plus rien. */
export const OVERSTAY_REMINDER_DAYS = [3, 10] as const;
const DAY_MS = 86_400_000;

/** Délai laissé par la mise en demeure avant la restriction (DECISIONS_JURIDIQUES § 7.1). */
export const OVERSTAY_FORMAL_NOTICE_DAYS = 8;
/** À partir de ce montant, un admin suit l'impayé à la main après la mise en demeure. */
export const OVERSTAY_MANUAL_FOLLOW_UP_AMOUNT = 50;

/** Prescription de l'action du professionnel contre le consommateur : 2 ans (C. conso. L218-2). */
export function overstayPrescriptionCutoff(now: Date): Date {
  const cutoff = new Date(now);
  cutoff.setFullYear(cutoff.getFullYear() - 2);
  return cutoff;
}

/**
 * Relance par email et push les dépassements encore dus aux échéances prévues. Chaque
 * relance est une prise atomique (`overstay_reminders` n → n+1) : deux passages simultanés
 * n'en envoient jamais deux. La dernière (J+10) vaut **mise en demeure** : elle annonce la
 * restriction des nouvelles réservations passé 8 jours — seulement au cycliste qui a accepté
 * les CGU qui la prévoient (§ 7.0) ; elle seule pose `overstay_formal_notice_at`.
 */
export async function sendOverstayReminders(now: Date = new Date()): Promise<number> {
  const due = await prisma.reservation.findMany({
    where: {
      overstayStatus: 'pending',
      overstayDueAt: { gt: overstayPrescriptionCutoff(now) },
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
    const final = r.overstayReminders + 1 === OVERSTAY_REMINDER_DAYS.length;
    const formalNotice = final && acceptedSanctions(r.cyclist?.termsVersion);
    const claim = await prisma.reservation.updateMany({
      where: { id: r.id, overstayStatus: 'pending', overstayReminders: r.overstayReminders },
      data: {
        overstayReminders: r.overstayReminders + 1,
        overstayRemindedAt: now,
        ...(formalNotice ? { overstayFormalNoticeAt: now } : {}),
      },
    });
    if (claim.count === 0) continue;
    const delivered = await notifyOverstay(r, 'reminder', { final, formalNotice });
    if (formalNotice && !delivered) {
      // Lot E : une mise en demeure qui n'est pas partie n'en est pas une — elle ouvrirait la
      // restriction du compte 8 jours plus tard. On rend la relance, le passage suivant la refera.
      await prisma.reservation.updateMany({
        where: { id: r.id, overstayReminders: r.overstayReminders + 1, overstayFormalNoticeAt: now },
        data: {
          overstayReminders: r.overstayReminders,
          overstayRemindedAt: r.overstayRemindedAt,
          overstayFormalNoticeAt: null,
        },
      });
      logger.warn('overstay.formal_notice_not_sent', { reservation_id: r.id });
      continue;
    }
    sent += 1;
  }
  return sent;
}

/**
 * Dépassement qui restreint le compte (§ 7.1) : encore dû, mis en demeure avec annonce de la
 * restriction depuis plus de 8 jours, non prescrit. Le paiement (ou la remise) le sort aussitôt
 * de `pending` : la restriction tombe sans autre écriture.
 */
export async function overstayRestriction(cyclistId: string, now: Date = new Date()) {
  return prisma.reservation.findFirst({
    where: {
      cyclistId,
      overstayStatus: 'pending',
      overstayFormalNoticeAt: { lte: new Date(now.getTime() - OVERSTAY_FORMAL_NOTICE_DAYS * DAY_MS) },
      overstayDueAt: { gt: overstayPrescriptionCutoff(now) },
    },
    select: { id: true, overstayAmount: true },
    orderBy: { overstayDueAt: 'asc' },
  });
}

/** Refuse une nouvelle réservation ou un nouveau pass tant qu'un dépassement mis en demeure reste dû. */
export async function assertNoOverstayRestriction(cyclistId: string, now: Date = new Date()) {
  const blocking = await overstayRestriction(cyclistId, now);
  if (blocking) {
    throw new ApiError(
      403,
      `Un dépassement de ${fmtMoney(Number(blocking.overstayAmount ?? 0))} reste à régler après mise en demeure : réglez-le depuis la page Paiements pour réserver à nouveau.`,
    );
  }
}

/**
 * Abandon automatique des dépassements prescrits (2 ans) : la créance n'est plus exigible en
 * justice, la restriction est levée. Le paiement ouvert est annulé avant (best-effort) ; un
 * paiement abouti ou en cours l'emporte. Tracé `overstay.write_off`, sans acteur.
 */
export async function writeOffPrescribedOverstays(now: Date = new Date()): Promise<number> {
  const prescribed = await prisma.reservation.findMany({
    where: { overstayStatus: 'pending', overstayDueAt: { lte: overstayPrescriptionCutoff(now) } },
    select: { id: true, overstayAmount: true, overstayPaymentIntentId: true, conciergeId: true },
    take: 200,
  });
  const stripe = getStripe();
  let done = 0;
  for (const r of prescribed) {
    if (stripe && r.overstayPaymentIntentId) {
      try {
        const intent = await stripe.paymentIntents.retrieve(r.overstayPaymentIntentId);
        if (intent.status === 'succeeded' || intent.status === 'processing') continue;
        if (intent.status !== 'canceled') await stripe.paymentIntents.cancel(intent.id);
      } catch (err) {
        logger.warn('overstay.write_off_intent_failed', { reservation_id: r.id, error: String(err) });
        continue;
      }
    }
    const claim = await prisma.reservation.updateMany({
      where: { id: r.id, overstayStatus: 'pending' },
      data: { overstayStatus: 'waived' },
    });
    if (claim.count === 0) continue;
    await recordAudit({
      action: 'overstay.write_off',
      targetType: 'reservation',
      targetId: r.id,
      metadata: { reason: 'prescription', amount: Number(r.overstayAmount ?? 0), concierge_id: r.conciergeId },
    });
    done += 1;
  }
  return done;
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

/**
 * Prévient le cycliste (email + push), best-effort : n'empêche jamais le check-out ni le règlement.
 * Renvoie vrai si l'email est parti (lot E : condition d'une mise en demeure).
 */
export async function notifyOverstay(
  reservation: Parameters<typeof overstayReceiptData>[0] & { cyclistId: string },
  kind: OverstayNotice,
  opts: { amount?: number; final?: boolean; formalNotice?: boolean } = {},
): Promise<boolean> {
  let delivered = false;
  try {
    const data = overstayReceiptData(reservation);
    const amount = fmtMoney(opts.amount ?? data.total);
    const site = data.conciergeName;
    if (data.customerEmail) {
      const subject: Record<OverstayNotice, string> = {
        due: `Dépassement à régler — ${site}`,
        paid: 'Votre reçu de dépassement BikeConciergerie',
        waived: `Dépassement annulé — ${site}`,
        reminder: opts.final
          ? `Mise en demeure — dépassement à régler (${site})`
          : `Rappel — dépassement à régler (${site})`,
        refunded: `Dépassement remboursé — ${site}`,
      };
      delivered = await sendEmail({
        to: data.customerEmail,
        subject: subject[kind],
        html: overstayEmailHtml({
          customerName: data.customerName,
          conciergeName: site,
          hours: reservation.overstayHours ?? 0,
          amount,
          kind,
          final: opts.final,
          formalNotice: opts.formalNotice,
          noticeDays: OVERSTAY_FORMAL_NOTICE_DAYS,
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
  return delivered;
}
