/**
 * Simulateur de revenus de la page « Devenir hôte » : **indicatif**. Le prix d'une vente est
 * calculé par le serveur (`server/src/pricing.ts`) et la commission écrite au paiement par
 * `recordSale` (`server/src/settlement.ts`) avec le taux en vigueur. Ce module reprend la même
 * formule — `min(montant, arrondi(montant × taux + forfait))` par paiement — et reçoit le taux
 * de `GET /commission-settings` : aucun taux n'est écrit ici (H4, plan d'acquisition).
 */

export interface CommissionTerms {
  /** Taux, ex. 0,18 pour 18 %. */
  rate: number;
  /** Forfait par paiement, en euros. */
  fixedFee: number;
}

/** Pass mensuel : une vente par place occupée et par mois. Journée : une vente par place et par jour occupé. */
export type HostRevenueMode = 'monthly' | 'daily';

export interface HostRevenueInput {
  spots: number;
  /** Taux d'occupation, de 0 à 100. */
  occupancy: number;
  /** Prix d'une vente (pass mensuel ou journée), fixé par l'hôte. */
  price: number;
  mode: HostRevenueMode;
}

export interface HostRevenueEstimate {
  /** Ventes estimées par mois. */
  sales: number;
  gross: number;
  commission: number;
  net: number;
  /** Commission d'une vente au prix saisi. */
  commissionPerSale: number;
  netPerSale: number;
}

/** Jours comptés dans un mois pour le stationnement à la journée. */
export const DAYS_PER_MONTH = 30;

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Commission d'un paiement : même formule que `recordSale`, jamais plus que le montant payé. */
export function commissionOf(amount: number, terms: CommissionTerms): number {
  return Math.min(amount, r2(amount * terms.rate + terms.fixedFee));
}

export function estimateHostRevenue(input: HostRevenueInput, terms: CommissionTerms): HostRevenueEstimate {
  const spots = Math.max(0, Math.floor(input.spots));
  const occupancy = Math.min(100, Math.max(0, input.occupancy)) / 100;
  const price = Math.max(0, r2(input.price));
  const occupied = spots * occupancy;
  const sales = Math.round(input.mode === 'monthly' ? occupied : occupied * DAYS_PER_MONTH);
  const commissionPerSale = commissionOf(price, terms);
  const netPerSale = r2(price - commissionPerSale);
  return {
    sales,
    gross: r2(sales * price),
    commission: r2(sales * commissionPerSale),
    net: r2(sales * netPerSale),
    commissionPerSale,
    netPerSale,
  };
}

/** « 18 % + 0,50 € par paiement » : libellé du taux en vigueur. */
export function commissionLabel(terms: CommissionTerms): string {
  const pct = `${(terms.rate * 100).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} %`;
  if (!terms.fixedFee) return `${pct} par paiement`;
  const fee = terms.fixedFee.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${pct} + ${fee} € par paiement`;
}
