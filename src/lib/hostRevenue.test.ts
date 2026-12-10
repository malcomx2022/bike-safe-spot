import { describe, it, expect } from 'vitest';
import { commissionLabel, commissionOf, estimateHostRevenue } from './hostRevenue';

const terms = { rate: 0.18, fixedFee: 0.5 };

describe('simulateur de revenus des hôtes', () => {
  it('reprend la formule de recordSale : taux + forfait par paiement, arrondi au centime', () => {
    expect(commissionOf(24.9, terms)).toBe(4.98);
    expect(commissionOf(6, terms)).toBe(1.58);
    // Jamais plus que le montant payé.
    expect(commissionOf(0.4, terms)).toBe(0.4);
  });

  it('pass mensuel : une vente par place occupée', () => {
    const e = estimateHostRevenue({ spots: 10, occupancy: 50, price: 24.9, mode: 'monthly' }, terms);
    expect(e).toEqual({ sales: 5, gross: 124.5, commission: 24.9, net: 99.6, commissionPerSale: 4.98, netPerSale: 19.92 });
  });

  it('journée : une vente par place et par jour occupé sur 30 jours', () => {
    const e = estimateHostRevenue({ spots: 4, occupancy: 25, price: 6, mode: 'daily' }, terms);
    expect(e.sales).toBe(30);
    expect(e.gross).toBe(180);
    expect(e.net).toBe(132.6);
  });

  it('borne les saisies hors limites', () => {
    const e = estimateHostRevenue({ spots: -3, occupancy: 140, price: -1, mode: 'monthly' }, terms);
    expect(e).toMatchObject({ sales: 0, gross: 0, net: 0 });
    expect(estimateHostRevenue({ spots: 10, occupancy: 140, price: 10, mode: 'monthly' }, terms).sales).toBe(10);
  });

  it('libelle le taux en vigueur', () => {
    expect(commissionLabel(terms)).toBe('18 % + 0,50 € par paiement');
    expect(commissionLabel({ rate: 0.15, fixedFee: 0 })).toBe('15 % par paiement');
  });
});
