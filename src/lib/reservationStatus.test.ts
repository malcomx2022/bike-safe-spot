import { describe, it, expect } from 'vitest';
import {
  isSettledPayment,
  RESERVATION_STATUS_LABELS,
  PAYMENT_STATUS_LABELS,
  reservationGroup,
  reservationStatusLabel,
  paymentStatusLabel,
  cyclistCancelClosed,
} from './reservationStatus';

// Statuts effectivement écrits par le serveur (server/src/routes/reservations.ts,
// payments.ts et validation.ts). Un statut manquant s'afficherait tel quel,
// en anglais, dans l'interface.
const SERVER_RESERVATION_STATUSES = ['pending', 'confirmed', 'in_progress', 'completed', 'cancelled'];
const SERVER_PAYMENT_STATUSES = ['pending', 'paid', 'failed', 'refunded', 'partially_refunded'];

describe('reservationStatus', () => {
  it('covers every reservation status the server can write', () => {
    for (const status of SERVER_RESERVATION_STATUSES) {
      expect(RESERVATION_STATUS_LABELS[status]).toBeTruthy();
      expect(reservationStatusLabel(status)).not.toBe(status);
    }
  });

  it('covers every payment status the server can write', () => {
    for (const status of SERVER_PAYMENT_STATUSES) {
      expect(PAYMENT_STATUS_LABELS[status]).toBeTruthy();
      expect(paymentStatusLabel(status)).not.toBe(status);
    }
  });

  it('falls back to the raw value for an unknown status rather than crashing', () => {
    expect(reservationStatusLabel('something_new')).toBe('something_new');
    expect(paymentStatusLabel('something_new')).toBe('something_new');
  });

  it('treats a partially refunded payment as settled, so it stays in the history', () => {
    expect(isSettledPayment('paid')).toBe(true);
    expect(isSettledPayment('refunded')).toBe(true);
    expect(isSettledPayment('partially_refunded')).toBe(true);
    expect(isSettledPayment('pending')).toBe(false);
  });

  it('routes each status to the right tab', () => {
    expect(reservationGroup('pending')).toBe('upcoming');
    expect(reservationGroup('confirmed')).toBe('upcoming');
    expect(reservationGroup('in_progress')).toBe('upcoming');
    expect(reservationGroup('completed')).toBe('past');
    expect(reservationGroup('cancelled')).toBe('cancelled');
  });
});

// Lot AG (décision M1) : même règle que `cyclistCancelClosed` côté serveur.
describe('cyclistCancelClosed', () => {
  const start = '2026-12-10T10:00:00.000Z';
  const at = (iso: string) => new Date(iso);

  it("laisse annuler une réservation payée jusqu'à 15 minutes après le début", () => {
    expect(cyclistCancelClosed({ start_date: start, payment_status: 'paid' }, at('2026-12-10T09:00:00.000Z'))).toBe(false);
    expect(cyclistCancelClosed({ start_date: start, payment_status: 'paid' }, at('2026-12-10T10:15:00.000Z'))).toBe(false);
  });

  it('ferme l\'annulation d\'une réservation payée au-delà de 15 minutes', () => {
    expect(cyclistCancelClosed({ start_date: start, payment_status: 'paid' }, at('2026-12-10T10:16:00.000Z'))).toBe(true);
    expect(
      cyclistCancelClosed({ start_date: start, payment_status: 'partially_refunded' }, at('2026-12-11T10:00:00.000Z')),
    ).toBe(true);
  });

  it('laisse toujours annuler une réservation impayée', () => {
    expect(cyclistCancelClosed({ start_date: start, payment_status: 'pending' }, at('2026-12-11T10:00:00.000Z'))).toBe(false);
  });
});
