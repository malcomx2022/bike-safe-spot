import { describeStatus, knownStatuses, statusClass, statusLabel } from './status';

/**
 * Adaptateur : les libellés et les couleurs vivent désormais dans
 * `src/lib/status.ts`, source de vérité unique de TOUS les statuts du produit.
 * Ce module garde sa signature parce qu'une vingtaine d'écrans l'importent ;
 * il ne porte plus aucune correspondance. Les nouveaux écrans passent
 * directement par `<StatusPill domain="reservation" …>`.
 */

const labelsOf = (domain: 'reservation' | 'payment') =>
  Object.fromEntries(knownStatuses(domain).map((s) => [s, statusLabel(domain, s)]));

export const RESERVATION_STATUS_LABELS: Record<string, string> = labelsOf('reservation');
export const PAYMENT_STATUS_LABELS: Record<string, string> = labelsOf('payment');

/** Un paiement encaissé, même partiellement remboursé ensuite. */
export const isSettledPayment = (status: string) =>
  status === 'paid' || status === 'refunded' || status === 'partially_refunded';

/**
 * Lot C — paiement qui ouvre le dépôt : encaissé, même s'il a ensuite été partiellement
 * remboursé (geste commercial, litige) — la réservation reste due. Même règle que le
 * check-in serveur (`DEPOSIT_PAYMENT_STATUSES`, `server/src/routes/validation.ts`).
 */
export const allowsDeposit = (status: string) => status === 'paid' || status === 'partially_refunded';

export const reservationStatusLabel = (status: string) => statusLabel('reservation', status);

export const paymentStatusLabel = (status: string) => statusLabel('payment', status);

export const reservationStatusClass = (status: string) => statusClass('reservation', status);

export const paymentStatusClass = (status: string) => statusClass('payment', status);

/** L'icône du statut, pour les écrans qui composent leur propre pastille. */
export const reservationStatusIcon = (status: string) => describeStatus('reservation', status).icon;

/** Regroupement utilisé par les onglets de « Mes réservations ». */
export type ReservationGroup = 'upcoming' | 'past' | 'cancelled';

export function reservationGroup(status: string): ReservationGroup {
  if (status === 'cancelled') return 'cancelled';
  if (status === 'completed') return 'past';
  return 'upcoming';
}

/**
 * Retard accepté sur l'heure de début à la création d'une réservation, en minutes.
 * Reprend `RESERVATION_START_TOLERANCE_MINUTES` (server/src/routes/reservations.ts) :
 * à modifier des deux côtés.
 */
export const RESERVATION_START_TOLERANCE_MINUTES = 15;

/**
 * Lot AG (décision M1) : une réservation payée ne s'annule plus par le cycliste au-delà de
 * `RESERVATION_START_TOLERANCE_MINUTES` après son heure de début — une absence est traitée comme
 * une non-présentation. Reprend `cyclistCancelClosed` (server/src/routes/reservations.ts) : à
 * modifier des deux côtés. Une réservation impayée reste annulable (rien n'est remboursé).
 */
export function cyclistCancelClosed(
  reservation: { start_date: string; payment_status: string },
  now: Date = new Date(),
): boolean {
  if (!allowsDeposit(reservation.payment_status)) return false;
  return now.getTime() > new Date(reservation.start_date).getTime() + RESERVATION_START_TOLERANCE_MINUTES * 60_000;
}
