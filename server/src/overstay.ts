import { prisma } from './prisma.js';
import { ApiError } from './http.js';
import { env } from './env.js';
import { commissionTerms, recordSale } from './settlement.js';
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
}): ReceiptData {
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

/** Prévient le cycliste (email + push), best-effort : n'empêche jamais le check-out ni le règlement. */
export async function notifyOverstay(
  reservation: Parameters<typeof overstayReceiptData>[0] & { cyclistId: string },
  kind: 'due' | 'paid' | 'waived',
) {
  try {
    const data = overstayReceiptData(reservation);
    const amount = fmtMoney(data.total);
    if (data.customerEmail) {
      await sendEmail({
        to: data.customerEmail,
        subject:
          kind === 'due'
            ? `Dépassement à régler — ${data.conciergeName}`
            : kind === 'paid'
              ? 'Votre reçu de dépassement BikeConciergerie'
              : `Dépassement annulé — ${data.conciergeName}`,
        html: overstayEmailHtml({
          customerName: data.customerName,
          conciergeName: data.conciergeName,
          hours: reservation.overstayHours ?? 0,
          amount,
          kind,
          payUrl: `${env.appUrl}/reservations`,
        }),
        ...(kind === 'paid'
          ? { attachments: [{ filename: `recu-depassement-${reservation.id}.pdf`, content: await generateReceiptPdf(data) }] }
          : {}),
      });
    }
    if (kind !== 'waived') {
      await sendPushToUser(reservation.cyclistId, {
        title: kind === 'due' ? 'Dépassement à régler' : 'Dépassement réglé',
        body:
          kind === 'due'
            ? `Vous avez récupéré votre vélo après l'heure de fin à ${data.conciergeName} : ${amount} à régler.`
            : `Votre dépassement à ${data.conciergeName} est réglé (${amount}).`,
        url: '/reservations',
      });
    }
  } catch (err) {
    logger.warn('overstay.notify_failed', {
      reservation_id: reservation.id,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
