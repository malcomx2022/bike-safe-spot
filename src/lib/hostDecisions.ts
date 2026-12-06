import type { PlatformSettingsDTO, ReservationDTO } from './apiTypes';

/**
 * Décisions de l'hôte sur une réservation : ce que l'écran propose.
 * Ces règles reprennent celles de `server/src/routes/reservations.ts` pour ne pas
 * offrir un bouton voué au refus — le serveur reste seul juge.
 */

const HOUR = 3_600_000;
const DAY_HOURS = 24;

type Decidable = Pick<ReservationDTO, 'status' | 'payment_status' | 'start_date' | 'end_date' | 'pass_id'>;

/** L'hôte peut annuler tant que le vélo n'a pas été déposé — jamais une période de pass
 *  (réglée par l'abonnement : le serveur répond 409, Lot A). */
export const canOwnerCancel = (r: Decidable) =>
  !r.pass_id && (r.status === 'pending' || r.status === 'confirmed') && r.payment_status !== 'refunded';

/** Fin du délai de grâce : 2 h après le début, 24 h pour une réservation de plus d'une journée. */
export function noShowAvailableAt(r: Pick<ReservationDTO, 'start_date' | 'end_date'>): Date {
  const start = new Date(r.start_date).getTime();
  const bookedHours = (new Date(r.end_date).getTime() - start) / HOUR;
  return new Date(start + (bookedHours <= DAY_HOURS ? 2 : 24) * HOUR);
}

/** Réservation payée, jamais déposée, hors période de pass : seule une telle réservation se clôt en non-présentation. */
const noShowCandidate = (r: Decidable) =>
  !r.pass_id &&
  r.status === 'confirmed' &&
  (r.payment_status === 'paid' || r.payment_status === 'partially_refunded');

export const canMarkNoShow = (r: Decidable, now = new Date()) =>
  noShowCandidate(r) && now >= noShowAvailableAt(r);

/**
 * Le créneau a commencé mais le délai de grâce court encore : l'heure à partir de
 * laquelle la non-présentation pourra être constatée, sinon `null`.
 */
export function noShowPendingUntil(r: Decidable, now = new Date()): Date | null {
  if (!noShowCandidate(r) || now < new Date(r.start_date)) return null;
  const until = noShowAvailableAt(r);
  return now < until ? until : null;
}

/**
 * P1-11 (DECISIONS_JURIDIQUES § 2.3) : deux tentatives de joindre le cycliste, tracées
 * depuis l'heure de début, avant tout constat ; cinq au plus. Mêmes bornes que
 * `server/src/noShow.ts`.
 */
export const NO_SHOW_CONTACTS_REQUIRED = 2;
export const MAX_CONTACT_ATTEMPTS = 5;

type Contactable = Decidable & Pick<ReservationDTO, 'no_show_contacts'>;

/** Le créneau a commencé sans le cycliste : l'hôte peut tracer une tentative de le joindre. */
export const canTraceContact = (r: Contactable, now = new Date()) =>
  noShowCandidate(r) && now >= new Date(r.start_date) && (r.no_show_contacts ?? 0) < MAX_CONTACT_ATTEMPTS;

/** Tentatives qui manquent encore avant de pouvoir constater la non-présentation. */
export const missingContacts = (r: Pick<ReservationDTO, 'no_show_contacts'>) =>
  Math.max(0, NO_SHOW_CONTACTS_REQUIRED - (r.no_show_contacts ?? 0));

/** Un dépassement encore dû peut être abandonné par l'hôte ; une fois réglé, non. */
export const canWaiveOverstay = (r: Pick<ReservationDTO, 'status' | 'overstay_status'>) =>
  r.status === 'completed' && r.overstay_status === 'pending';

/**
 * Pénalité que l'hôte devra s'il annule lui-même une réservation payée : un taux de ce qui
 * reste payé (Lot I : `acquired_amount`, après un geste ou un litige), avec un minimum et un
 * plafond (même calcul que `server/src/penalties.ts`). 0 pour une réservation impayée.
 * `null` tant que les réglages ne sont pas chargés.
 */
export function hostPenaltyEstimate(
  r: Pick<ReservationDTO, 'payment_status' | 'total_amount' | 'acquired_amount'>,
  config: PlatformSettingsDTO | undefined,
): number | null {
  if (r.payment_status !== 'paid' && r.payment_status !== 'partially_refunded') return 0;
  if (!config) return null;
  const base = r.acquired_amount ?? r.total_amount;
  const raw = Math.max(config.host_cancel_penalty_min, config.host_cancel_penalty_rate * base);
  return Math.round(Math.max(0, Math.min(config.host_cancel_penalty_max, raw)) * 100) / 100;
}
