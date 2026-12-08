import rateLimit, { type Store } from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import Redis from 'ioredis';
import type { Request, RequestHandler } from 'express';
import { env, redisEnabled } from '../env.js';
import { logger } from '../logger.js';
import { failFastRedisOptions } from '../redisOptions.js';

// Rate limiting is disabled under NODE_ENV=test so the integration suite (which
// signs up many accounts) is not throttled.
const passthrough: RequestHandler = (_req, _res, next) => next();

// A dedicated Redis client for the rate-limit counters, created only when REDIS_URL is set.
// Without it each API replica keeps its own in-memory counters, so the effective limit is
// (max × number of replicas) and an attacker can spread requests to multiply their budget.
// A shared Redis store makes the per-IP limit hold across the whole fleet (D — DoS).
let rateLimitRedis: Redis | null = null;
function getRateLimitRedis(): Redis {
  if (!rateLimitRedis) {
    rateLimitRedis = new Redis(env.redisUrl, failFastRedisOptions());
    rateLimitRedis.on('error', (err) => logger.error('redis.rate_limit_error', { error: err.message }));
  }
  return rateLimitRedis;
}

// Builds a Redis-backed store when REDIS_URL is configured; otherwise returns undefined so
// express-rate-limit falls back to its in-memory store (fine for a single instance).
function makeStore(prefix: string): Store | undefined {
  if (!redisEnabled()) return undefined;
  const client = getRateLimitRedis();
  // ioredis `call` is typed (command, ...args); cast so we can forward the raw arg list.
  const sendCommand = (...args: string[]): Promise<never> =>
    (client.call as unknown as (...a: string[]) => Promise<never>)(...args);
  const store = new RedisStore({ sendCommand, prefix });
  // Le magasin charge ses scripts dès sa création : Redis absent au démarrage, ces promesses
  // rejetées non suivies déclencheraient `unhandledRejection` (arrêt du serveur). Elles sont
  // rechargées à la première requête (`retryableIncrement`).
  const scripts = store as unknown as { incrementScriptSha?: Promise<unknown>; getScriptSha?: Promise<unknown> };
  scripts.incrementScriptSha?.catch(() => undefined);
  scripts.getScriptSha?.catch(() => undefined);
  return store;
}

/**
 * Lot V : Redis en panne, le limiteur laisse passer (`passOnStoreError`) plutôt que de
 * bloquer toute l'API ; la panne est journalisée par le client Redis.
 */
export const storeOptions = { passOnStoreError: true } as const;

/** Broad limiter for the whole API. */
export const globalLimiter: RequestHandler =
  env.nodeEnv === 'test'
    ? passthrough
    : rateLimit({
        windowMs: env.rateLimitWindowMs,
        max: env.rateLimitMax,
        standardHeaders: true,
        legacyHeaders: false,
        ...storeOptions,
        store: makeStore('rl:global:'),
        message: { error: 'Trop de requêtes, veuillez réessayer plus tard' },
      });

/** Formulaire public de prospects employeurs : quelques envois par IP et par fenêtre (anti-spam). */
export const leadLimiter: RequestHandler =
  env.nodeEnv === 'test'
    ? passthrough
    : rateLimit({
        windowMs: env.rateLimitWindowMs,
        max: 10,
        standardHeaders: true,
        legacyHeaders: false,
        ...storeOptions,
        store: makeStore('rl:lead:'),
        message: { error: 'Trop de demandes, veuillez réessayer plus tard' },
      });

/** Routes d'authentification qui éprouvent un mot de passe, un code ou un jeton envoyé par email. */
export const AUTH_LIMITED_PATHS = new Set([
  '/signup',
  '/login',
  '/forgot-password',
  '/reset-password',
  '/verify-email',
  '/resend-verification',
  '/change-password',
  '/mfa/setup',
  '/mfa/enable',
  '/mfa/disable',
]);

/** Lot V : le limiteur d'authentification ne compte que les essais de secret. */
export const skipUnlimitedAuthPath = (req: Request): boolean => !AUTH_LIMITED_PATHS.has(req.path);

/** Stricter limiter for authentication (login/signup) to slow credential attacks. */
export const authLimiter: RequestHandler =
  env.nodeEnv === 'test'
    ? passthrough
    : rateLimit({
        windowMs: env.rateLimitWindowMs,
        max: env.authRateLimitMax,
        standardHeaders: true,
        legacyHeaders: false,
        ...storeOptions,
        store: makeStore('rl:auth:'),
        // Lot V : seules les routes qui éprouvent un secret sont comptées. Le rafraîchissement
        // (cookie de session), la déconnexion et la lecture du compte n'en éprouvent aucun :
        // derrière une IP partagée, au-delà d'une trentaine de sessions, le rafraîchissement
        // recevait 429 et déconnectait les utilisateurs.
        skip: skipUnlimitedAuthPath,
        message: { error: 'Trop de tentatives, veuillez réessayer plus tard' },
      });

/** Closes the rate-limit Redis client (graceful shutdown). No-op when Redis is disabled. */
export async function closeRateLimitStore(): Promise<void> {
  if (rateLimitRedis) {
    await rateLimitRedis.quit().catch(() => undefined);
    rateLimitRedis = null;
  }
}
