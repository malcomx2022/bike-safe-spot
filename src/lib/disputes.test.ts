import { describe, it, expect } from 'vitest';
import type { DisputeDTO, ReservationDTO } from './apiTypes';
import { canOpenDispute, PASS_PERIOD_REFUND_BLOCKED, refundBlockedReason } from './disputes';

describe('canOpenDispute (lot U)', () => {
  it('suit la règle du serveur : payée ou remboursée en partie, quel que soit le statut', () => {
    expect(canOpenDispute({ payment_status: 'paid' })).toBe(true);
    expect(canOpenDispute({ payment_status: 'partially_refunded' })).toBe(true);
    expect(canOpenDispute({ payment_status: 'refunded' })).toBe(false);
    expect(canOpenDispute({ payment_status: 'pending' })).toBe(false);
  });
});

describe('refundBlockedReason (lot AI, F3)', () => {
  const dispute = (r: Partial<ReservationDTO>): DisputeDTO =>
    ({
      id: 'd1',
      reservation_id: 'r1',
      status: 'open',
      reservations: { payment_status: 'paid', acquired_amount: 20, total_amount: 20, ...r } as ReservationDTO,
    }) as DisputeDTO;

  it('ne propose pas de rembourser une période de pass (le serveur refuse, 409)', () => {
    expect(refundBlockedReason(dispute({ pass_id: 'p1' }))).toBe(PASS_PERIOD_REFUND_BLOCKED);
  });
  it('laisse rembourser une réservation ordinaire payée', () => {
    expect(refundBlockedReason(dispute({ pass_id: null }))).toBeNull();
  });
});
