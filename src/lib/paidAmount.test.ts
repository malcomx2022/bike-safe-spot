import { describe, it, expect } from 'vitest';
import { paidAmountLabel, paidBreakdown, paidByCyclist } from './paidAmount';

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

// Lot AF (F3) : écrans de l'hôte et liste du cycliste.
describe('paidAmountLabel', () => {
  it('montre le net et le montant initial après un remboursement partiel', () => {
    const label = paidAmountLabel({ total_amount: 12, payment_status: 'partially_refunded', acquired_amount: 3.6 });
    expect(label).toMatch(/^3,60\s€ \(réglé 12,00\s€\)$/);
  });
  it('sinon le montant initial seul', () => {
    expect(paidAmountLabel({ total_amount: 12, payment_status: 'paid', acquired_amount: 12 })).toMatch(/^12,00\s€$/);
  });
});

describe('paidByCyclist', () => {
  const res = { total_amount: 20, overstay_amount: 6 };
  it('net de la vente remboursée en partie (plateforme + hôte)', () => {
    expect(paidByCyclist({ kind: 'booking', status: 'pending', platform_amount: 1, owner_payout_amount: 4 }, res)).toEqual({
      initial: 20, net: 5, partial: true,
    });
  });
  it('vente intacte ou remboursée en entier : le montant initial', () => {
    expect(paidByCyclist({ kind: 'booking', status: 'paid', platform_amount: 3, owner_payout_amount: 17 }, res).partial).toBe(false);
    expect(paidByCyclist({ kind: 'booking', status: 'refunded', platform_amount: 3, owner_payout_amount: 17 }, res).net).toBe(20);
  });
  it('dépassement : sur le montant du dépassement', () => {
    expect(paidByCyclist({ kind: 'overstay', status: 'pending', platform_amount: 0.6, owner_payout_amount: 2.4 }, res)).toEqual({
      initial: 6, net: 3, partial: true,
    });
  });
});
