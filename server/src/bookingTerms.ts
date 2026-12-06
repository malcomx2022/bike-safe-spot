import type { Prisma } from '@prisma/client';

/**
 * Lot F — conditions figées à la réservation. Sans elles, l'hôte pouvait, après le paiement,
 * passer ses frais d'annulation à 100 % ou relever son tarif horaire avant de constater une
 * non-présentation ou un dépassement : la réservation déjà prise suivait. Toute création de
 * réservation y copie les conditions du site (`bookedTermsOf`) ; annulation, non-présentation
 * et dépassement ne lisent que la réservation (`bookedRates`, `cancellationFeeRateAt`).
 */
type SiteTerms = Pick<
  Prisma.ConciergeServiceGetPayload<object>,
  'hourlyRate' | 'dailyRate' | 'cancellationCutoffHours' | 'cancellationFeeRate'
>;

export function bookedTermsOf(site: SiteTerms) {
  return {
    bookedHourlyRate: site.hourlyRate,
    bookedDailyRate: site.dailyRate,
    bookedCancellationCutoffHours: site.cancellationCutoffHours,
    bookedCancellationFeeRate: site.cancellationFeeRate,
  };
}

type BookedReservation = {
  startDate: Date;
  bookedHourlyRate: Prisma.Decimal | number;
  bookedDailyRate: Prisma.Decimal | number;
  bookedCancellationCutoffHours: number;
  bookedCancellationFeeRate: Prisma.Decimal | number;
};

/** Tarifs de la réservation (non-présentation, dépassement). */
export function bookedRates(r: Pick<BookedReservation, 'bookedHourlyRate' | 'bookedDailyRate'>) {
  return { hourly: Number(r.bookedHourlyRate), daily: Number(r.bookedDailyRate) };
}

/** Part retenue à l'annulation par le cycliste, selon la politique acceptée en réservant. */
export function cancellationFeeRateAt(r: BookedReservation, now: Date = new Date()): number {
  const hoursUntilStart = (r.startDate.getTime() - now.getTime()) / 3_600_000;
  if (hoursUntilStart >= r.bookedCancellationCutoffHours) return 0;
  return Math.min(1, Math.max(0, Number(r.bookedCancellationFeeRate)));
}
