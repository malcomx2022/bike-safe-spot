/**
 * Copie de `server/src/pricing.ts` pour **afficher** le prix avant de réserver : le
 * serveur le recalcule et seul son montant est débité. `pricing.test.ts` compare les deux
 * barèmes sur une grille de cas — modifier l'un sans l'autre fait échouer le test.
 */

export interface Rates {
  hourly: number;
  daily: number;
  weekly?: number | null;
  monthly?: number | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Heures facturées : toute heure entamée compte, une au minimum. */
export function billedHours(start: Date, end: Date): number {
  return Math.max(1, Math.ceil((end.getTime() - start.getTime()) / 3_600_000));
}

/** Prix d'une réservation : le plus grand palier disponible (heure, jour, semaine, mois). */
export function computeTotal(start: Date, end: Date, rates: Rates): number {
  const hours = billedHours(start, end);
  if (hours < 24) return r2(hours * rates.hourly);

  const days = Math.ceil(hours / 24);
  if (days < 7) return r2(days * rates.daily);

  if (days < 30) {
    if (rates.weekly && rates.weekly > 0) return r2(Math.ceil(days / 7) * rates.weekly);
    return r2(days * rates.daily);
  }

  if (rates.monthly && rates.monthly > 0) return r2(Math.ceil(days / 30) * rates.monthly);
  if (rates.weekly && rates.weekly > 0) return r2(Math.ceil(days / 7) * rates.weekly);
  return r2(days * rates.daily);
}

/** Mensualités du site par période d'abonnement. Annuel : 10 × le mensuel, « 2 mois offerts ». */
export const SUBSCRIPTION_MONTHS = { monthly: 1, yearly: 10 } as const;
export type SubscriptionCode = keyof typeof SUBSCRIPTION_MONTHS;

/** Prix d'une période de pass dérivé du `monthly_rate` du site. */
export function subscriptionPrice(code: SubscriptionCode, monthlyRate: number): number {
  return r2(monthlyRate * SUBSCRIPTION_MONTHS[code]);
}
