/**
 * Lot AB : une erreur de Stripe ne dit pas toujours si l'opération a eu lieu.
 *
 * Résultat **inconnu** (l'argent a pu bouger) :
 * - coupure réseau ou délai dépassé (`StripeConnectionError`) ;
 * - erreur de Stripe (`StripeAPIError`, statut ≥ 500) ;
 * - 409 : clé d'idempotence en usage par une requête encore en cours — typiquement le nouvel
 *   essai du SDK qui croise la requête d'origine (`StripeIdempotencyError`), ou verrou ;
 * - 429 : après un premier essai coupé, le nouvel essai refusé ne dit rien du premier.
 *
 * Refus **certain** : les autres 4xx (requête invalide, solde insuffisant, carte, droits), et
 * une erreur levée hors Stripe avant l'envoi. Un nouvel essai d'une requête déjà passée
 * reçoit la réponse mémorisée de sa clé, jamais un 4xx : un 4xx prouve que rien n'est parti.
 *
 * Module séparé de `stripe.ts`, que les tests remplacent par un SDK simulé.
 */
const UNKNOWN_TYPES = new Set(['StripeConnectionError', 'StripeAPIError', 'StripeIdempotencyError', 'StripeRateLimitError']);

export function stripeOutcomeUnknown(err: unknown): boolean {
  const e = err as { type?: string; statusCode?: number } | null;
  if (!e || typeof e !== 'object') return false;
  if (e.type && UNKNOWN_TYPES.has(e.type)) return true;
  return typeof e.statusCode === 'number' && (e.statusCode >= 500 || e.statusCode === 409 || e.statusCode === 429);
}
