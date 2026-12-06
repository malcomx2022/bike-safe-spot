import type { ReservationDTO } from './apiTypes';

/**
 * Lot F — conditions d'une réservation : celles figées en réservant (`booked_*`), que le
 * serveur applique à l'annulation, à la non-présentation et au dépassement. La fiche du site
 * peut avoir changé depuis : elle ne sert qu'à défaut (réponse ancienne sans ces champs).
 */
type WithTerms = Pick<
  ReservationDTO,
  | 'booked_hourly_rate'
  | 'booked_daily_rate'
  | 'booked_cancellation_cutoff_hours'
  | 'booked_cancellation_fee_rate'
  | 'concierge_services'
>;

export function reservationRates(r: WithTerms): { hourly: number; daily: number } {
  return {
    hourly: Number(r.booked_hourly_rate ?? r.concierge_services?.hourly_rate ?? 0),
    daily: Number(r.booked_daily_rate ?? r.concierge_services?.daily_rate ?? 0),
  };
}

export function reservationCancellationPolicy(r: WithTerms): { cutoffHours: number; feeRate: number } | null {
  const cutoff = r.booked_cancellation_cutoff_hours ?? r.concierge_services?.cancellation_cutoff_hours;
  const rate = r.booked_cancellation_fee_rate ?? r.concierge_services?.cancellation_fee_rate;
  if (cutoff == null) return null;
  return { cutoffHours: Number(cutoff), feeRate: Number(rate ?? 0) };
}
