import type { RedisOptions } from 'ioredis';
import { env } from './env.js';

/**
 * Lot V : options des clients Redis qui servent une requête (limiteur de débit, tickets SSE,
 * publication du bus). Avec `maxRetriesPerRequest: null`, une panne de Redis faisait attendre
 * chaque commande jusqu'à la reconnexion : toute l'API restait bloquée derrière le limiteur,
 * sondes de santé comprises. Ici, une commande échoue après une tentative de reconnexion ou
 * `REDIS_COMMAND_TIMEOUT_MS`, et l'appelant se replie (limiteur ouvert, erreur 5xx).
 * Le client d'abonnement (SUBSCRIBE) garde ses réessais : il se réabonne seul au retour.
 */
export function failFastRedisOptions(): RedisOptions {
  return { maxRetriesPerRequest: 1, commandTimeout: env.redisCommandTimeoutMs };
}
