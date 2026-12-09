import { prisma } from './prisma.js';
import { env } from './env.js';
import { getStripe } from './stripe.js';
import { logger } from './logger.js';
import { emitAvailabilityChanged } from './events.js';

/**
 * P1-11 — une réservation `pending` jamais payée occupe une place (anti-surbooking) : sans
 * limite, un panier abandonné bloque le site indéfiniment. Passé `PENDING_RESERVATION_TTL_MINUTES`
 * après sa création, elle est annulée et la place libérée.
 *
 * L'échéance se déduit de `created_at` : pas de colonne, donc rien à maintenir en phase.
 */
const ttlMs = () => env.pendingReservationTtlMinutes * 60_000;

/** Heure limite de paiement d'une réservation en attente ; null si l'expiration est coupée. */
export function pendingExpiresAt(createdAt: Date): Date | null {
  return ttlMs() > 0 ? new Date(createdAt.getTime() + ttlMs()) : null;
}

/** Lot traité par passage : borne la durée d'un passage, le suivant prend la suite. */
const BATCH = 200;
/**
 * Lot AE (E6) : une réservation sautée (paiement en cours ou abouti, Stripe injoignable) n'est
 * relue qu'après ce délai. Sans lui, 200 réservations sautées occupaient chaque lot — les
 * suivantes n'étaient jamais expirées — et coûtaient 200 appels Stripe par minute.
 */
export const EXPIRY_RETRY_DELAY_MS = 10 * 60 * 1000;

/**
 * Annule les réservations en attente échues. Un paiement Stripe ouvert est d'abord annulé,
 * pour qu'il ne puisse plus aboutir sur une réservation annulée ; s'il a déjà abouti ou est
 * en cours de traitement, la réservation est laissée au règlement (webhook ou `/confirm`).
 * Rejouable et sans double effet : chaque annulation est une prise atomique.
 * Retourne le nombre de réservations annulées.
 */
export async function expirePendingReservations(now: Date = new Date()): Promise<number> {
  if (ttlMs() <= 0) return 0;
  const stale = await prisma.reservation.findMany({
    where: {
      status: 'pending',
      paymentStatus: 'pending',
      createdAt: { lt: new Date(now.getTime() - ttlMs()) },
      OR: [{ expiryRetryAt: null }, { expiryRetryAt: { lte: now } }],
    },
    select: { id: true, conciergeId: true, paymentIntentId: true },
    orderBy: { createdAt: 'asc' },
    take: BATCH,
  });

  const stripe = getStripe();
  const skip = (id: string) =>
    prisma.reservation.update({ where: { id }, data: { expiryRetryAt: new Date(now.getTime() + EXPIRY_RETRY_DELAY_MS) } });
  let expired = 0;
  for (const r of stale) {
    if (stripe && r.paymentIntentId) {
      try {
        const intent = await stripe.paymentIntents.retrieve(r.paymentIntentId);
        if (intent.status === 'succeeded' || intent.status === 'processing') {
          await skip(r.id);
          continue;
        }
        if (intent.status !== 'canceled') await stripe.paymentIntents.cancel(intent.id);
      } catch (err) {
        // Paiement abouti entre-temps, ou Stripe injoignable : on n'annule pas à l'aveugle.
        logger.warn('reservations.expiry_intent_not_cancelled', {
          reservation_id: r.id,
          error: err instanceof Error ? err.message : String(err),
        });
        await skip(r.id);
        continue;
      }
    }
    const claim = await prisma.reservation.updateMany({
      where: { id: r.id, status: 'pending', paymentStatus: 'pending' },
      data: { status: 'cancelled' },
    });
    if (claim.count === 0) continue;
    expired += 1;
    emitAvailabilityChanged(r.conciergeId);
  }
  if (expired > 0) logger.info('reservations.pending_expired', { count: expired });
  return expired;
}
