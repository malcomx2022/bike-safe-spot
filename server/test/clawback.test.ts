import { describe, it, expect, vi, beforeEach } from 'vitest';

// P1-14 : la branche Stripe de la reprise, SDK simulé (la suite tourne en mode mock).
const { createReversal, listReversals, stripeState } = vi.hoisted(() => ({
  createReversal: vi.fn(),
  // Lot Q : les reprises déjà faites sont relues avant d'en créer une.
  listReversals: vi.fn(async () => ({ data: [] })),
  stripeState: { enabled: true },
}));
vi.mock('../src/stripe.js', () => ({
  getStripe: () => (stripeState.enabled ? { transfers: { createReversal, listReversals } } : null),
}));

import { clawbackOwnerShare } from '../src/refunds.js';
import { ApiError } from '../src/http.js';

// 4 € payés, commission 15 % : plateforme 0,60, hôte 3,40, versés par le lot du transfert tr_1.
const reservation = (status = 'paid', stripeTransferId: string | null = 'tr_1') => ({
  id: 'res_1',
  totalAmount: 4,
  commission: {
    id: 'c1',
    ownerId: 'owner_1',
    status,
    platformAmount: 0.6,
    ownerPayoutAmount: 3.4,
    payout: { status: 'paid', stripeTransferId },
  },
});

describe('clawbackOwnerShare (P1-14)', () => {
  beforeEach(() => {
    createReversal.mockReset();
    createReversal.mockResolvedValue({ id: 'trr_1' });
    stripeState.enabled = true;
  });

  it('reverses the owner share on the payout transfer before any refund', async () => {
    expect(await clawbackOwnerShare(reservation(), 2, 'prorata')).toBe('trr_1');
    expect(createReversal).toHaveBeenCalledWith(
      'tr_1',
      { amount: 170, metadata: { reservationId: 'res_1', commissionId: 'c1', acquired: '400' } },
      { idempotencyKey: 'clawback_c1_400_170' },
    );
  });

  it('retries with the same idempotency key while the refund is not written', async () => {
    await clawbackOwnerShare(reservation(), 2, 'prorata');
    await clawbackOwnerShare(reservation(), 2, 'prorata');
    const keys = createReversal.mock.calls.map((call) => call[2].idempotencyKey);
    expect(keys[0]).toBe(keys[1]);
  });

  it('takes the owner share first on a dispute', async () => {
    await clawbackOwnerShare(reservation(), 0.5, 'owner_first');
    expect(createReversal.mock.calls[0][1].amount).toBe(50);
  });

  it('does nothing when the owner share is still due, or without Stripe', async () => {
    expect(await clawbackOwnerShare(reservation('pending'), 2, 'prorata')).toBeNull();
    stripeState.enabled = false;
    expect(await clawbackOwnerShare(reservation(), 2, 'prorata')).toBeNull();
    expect(createReversal).not.toHaveBeenCalled();
  });

  it('refuses (409) when the paid share has no transfer, or when Stripe refuses the reversal', async () => {
    const noTransfer = clawbackOwnerShare(reservation('paid', null), 2, 'prorata');
    await expect(noTransfer).rejects.toBeInstanceOf(ApiError);
    await expect(noTransfer).rejects.toMatchObject({ status: 409 });

    createReversal.mockRejectedValue(new Error('balance_insufficient'));
    await expect(clawbackOwnerShare(reservation(), 2, 'prorata')).rejects.toMatchObject({ status: 409 });
  });
});
