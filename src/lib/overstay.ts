import type { ReservationDTO } from './apiTypes';

/**
 * Dépassement de l'heure de fin : même barème que `server/src/overstay.ts` (le serveur
 * reste seul juge). 15 minutes de tolérance, puis chaque heure entamée depuis l'heure de
 * fin au tarif horaire, plafonné à un jour (réservation de 24 h au plus) ou sept jours.
 * Une période de pass n'en produit jamais.
 */
export const OVERSTAY_GRACE_MINUTES = 15;
const HOUR = 3_600_000;

export function overstayEstimate(
  r: Pick<ReservationDTO, 'start_date' | 'end_date' | 'pass_id'>,
  rates: { hourly: number; daily: number },
  now = new Date(),
): { minutes: number; hours: number; amount: number; capped: boolean } | null {
  const end = new Date(r.end_date).getTime();
  const late = now.getTime() - end;
  if (late <= 0) return null;
  const minutes = Math.floor(late / 60_000);
  if (r.pass_id || late <= OVERSTAY_GRACE_MINUTES * 60_000) return { minutes, hours: 0, amount: 0, capped: false };
  const hours = Math.ceil(late / HOUR);
  const booked = (end - new Date(r.start_date).getTime()) / HOUR;
  const cap = (booked <= 24 ? 1 : 7) * rates.daily;
  const raw = hours * rates.hourly;
  const capped = cap > 0 && raw > cap;
  return { minutes, hours, amount: Math.round((capped ? cap : raw) * 100) / 100, capped };
}
