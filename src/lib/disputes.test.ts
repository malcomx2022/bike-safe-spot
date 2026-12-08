import { describe, it, expect } from 'vitest';
import { canOpenDispute } from './disputes';

describe('canOpenDispute (lot U)', () => {
  it('suit la règle du serveur : payée ou remboursée en partie, quel que soit le statut', () => {
    expect(canOpenDispute({ payment_status: 'paid' })).toBe(true);
    expect(canOpenDispute({ payment_status: 'partially_refunded' })).toBe(true);
    expect(canOpenDispute({ payment_status: 'refunded' })).toBe(false);
    expect(canOpenDispute({ payment_status: 'pending' })).toBe(false);
  });
});
