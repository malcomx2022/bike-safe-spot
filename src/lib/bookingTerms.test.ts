import { describe, it, expect } from 'vitest';
import { reservationCancellationPolicy, reservationRates } from './bookingTerms';

// Lot F : l'écran annonce les conditions que le serveur appliquera — celles figées en réservant.
const site = { hourly_rate: 50, daily_rate: 200, cancellation_cutoff_hours: 240, cancellation_fee_rate: 1 };
type Terms = Parameters<typeof reservationRates>[0];
const booked = {
  booked_hourly_rate: 2,
  booked_daily_rate: 15,
  booked_cancellation_cutoff_hours: 24,
  booked_cancellation_fee_rate: 0.5,
  concierge_services: site,
} as unknown as Terms;
const legacy = { concierge_services: site } as unknown as Terms;

describe('bookingTerms', () => {
  it('préfère les tarifs et la politique figés sur la réservation à ceux de la fiche', () => {
    expect(reservationRates(booked)).toEqual({ hourly: 2, daily: 15 });
    expect(reservationCancellationPolicy(booked)).toEqual({ cutoffHours: 24, feeRate: 0.5 });
  });

  it('retombe sur la fiche pour une réponse sans conditions figées', () => {
    expect(reservationRates(legacy)).toEqual({ hourly: 50, daily: 200 });
    expect(reservationCancellationPolicy(legacy)).toEqual({ cutoffHours: 240, feeRate: 1 });
  });

  it('garde un taux de frais nul (0 %) figé plutôt que celui de la fiche', () => {
    const free = { ...booked, booked_cancellation_fee_rate: 0 } as Terms;
    expect(reservationCancellationPolicy(free)).toEqual({ cutoffHours: 24, feeRate: 0 });
  });

  it('ne promet aucune politique sans délai connu', () => {
    expect(reservationCancellationPolicy({ concierge_services: null } as unknown as Terms)).toBeNull();
    expect(reservationRates({ concierge_services: null } as unknown as Terms)).toEqual({ hourly: 0, daily: 0 });
  });
});
