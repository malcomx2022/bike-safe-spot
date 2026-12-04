/**
 * Barèmes de prix, sans dépendance : `src/lib/pricing.ts` (front) en est la copie, et
 * `src/lib/pricing.test.ts` vérifie que les deux rendent les mêmes montants. Toute règle
 * modifiée ici doit l'être là-bas (et inversement) — le test échoue sinon.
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

/**
 * Server-side price computation. The old client sent `total_amount` directly,
 * which let a user book at any price. We derive it from the concierge's rates and
 * the booked duration, choosing the largest available pricing tier that fits and
 * falling back to a smaller unit when a weekly/monthly rate is not set.
 */
export function computeTotal(start: Date, end: Date, rates: Rates): number {
  const hours = billedHours(start, end);
  if (hours < 24) return r2(hours * rates.hourly);

  const days = Math.ceil(hours / 24);
  if (days < 7) return r2(days * rates.daily);

  if (days < 30) {
    if (rates.weekly && rates.weekly > 0) return r2(Math.ceil(days / 7) * rates.weekly);
    return r2(days * rates.daily);
  }

  // 30+ days: prefer monthly, then weekly, then daily.
  if (rates.monthly && rates.monthly > 0) return r2(Math.ceil(days / 30) * rates.monthly);
  if (rates.weekly && rates.weekly > 0) return r2(Math.ceil(days / 7) * rates.weekly);
  return r2(days * rates.daily);
}

/** Mensualités du site par période d'abonnement. Annuel : 10 × le mensuel, « 2 mois offerts » (D1). */
export const SUBSCRIPTION_MONTHS = { monthly: 1, yearly: 10 } as const;
export type SubscriptionCode = keyof typeof SUBSCRIPTION_MONTHS;

/** Prix d'une période de pass dérivé du `monthly_rate` du site (formule sans prix fixé). */
export function subscriptionPrice(code: SubscriptionCode, monthlyRate: number): number {
  return r2(monthlyRate * SUBSCRIPTION_MONTHS[code]);
}
