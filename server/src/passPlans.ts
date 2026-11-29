import { prisma } from './prisma.js';

/**
 * Formules de pass de référence (B1). `price: null` = prix dérivé du site (D1) :
 * mensuel = `monthly_rate`, journée = `daily_rate`, annuel = 10 × `monthly_rate`
 * (« 2 mois offerts », décision du 2026-11-29 ; calcul en B3).
 */
export const DEFAULT_PASS_PLANS = [
  { code: 'monthly', name: 'Pass mensuel', durationDays: 30, price: null },
  { code: 'day', name: 'Pass journée', durationDays: 1, price: null },
  { code: 'yearly', name: 'Pass annuel', durationDays: 365, price: null },
];

/**
 * Crée les formules manquantes sans toucher aux existantes (`ON CONFLICT DO NOTHING`) :
 * rejouer le seed n'écrase jamais un prix modifié depuis. Retourne le nombre créé.
 */
export async function ensurePassPlans(): Promise<number> {
  const { count } = await prisma.passPlan.createMany({ data: DEFAULT_PASS_PLANS, skipDuplicates: true });
  return count;
}
