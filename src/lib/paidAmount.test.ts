import { describe, it, expect } from 'vitest';
import { paidBreakdown } from './paidAmount';

// Lot Z (F5) : une réservation remboursée en partie n'affiche jamais le montant initial comme payé.
describe('paidBreakdown', () => {
  it('payée : le montant réglé est le total', () => {
    expect(paidBreakdown({ total_amount: 12, payment_status: 'paid', acquired_amount: 12 })).toEqual({
      initial: 12, refunded: 0, net: 12, partial: false,
    });
  });

  it('remboursée en partie : net = ce qui reste acquis, remboursé = la différence', () => {
    expect(paidBreakdown({ total_amount: 12, payment_status: 'partially_refunded', acquired_amount: 3.6 })).toEqual({
      initial: 12, refunded: 8.4, net: 3.6, partial: true,
    });
  });

  it('sans montant acquis servi : on ne l’invente pas', () => {
    expect(paidBreakdown({ total_amount: 12, payment_status: 'partially_refunded' }).partial).toBe(false);
  });
});
