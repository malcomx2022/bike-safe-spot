import rateLimit from 'express-rate-limit';
import type { RequestHandler } from 'express';
import { env } from '../env.js';

// Rate limiting is disabled under NODE_ENV=test so the integration suite (which
// signs up many accounts) is not throttled.
const passthrough: RequestHandler = (_req, _res, next) => next();

/** Broad limiter for the whole API. */
export const globalLimiter: RequestHandler =
  env.nodeEnv === 'test'
    ? passthrough
    : rateLimit({
        windowMs: env.rateLimitWindowMs,
        max: env.rateLimitMax,
        standardHeaders: true,
        legacyHeaders: false,
        message: { error: 'Trop de requêtes, veuillez réessayer plus tard' },
      });

/** Stricter limiter for authentication (login/signup) to slow credential attacks. */
export const authLimiter: RequestHandler =
  env.nodeEnv === 'test'
    ? passthrough
    : rateLimit({
        windowMs: env.rateLimitWindowMs,
        max: env.authRateLimitMax,
        standardHeaders: true,
        legacyHeaders: false,
        message: { error: 'Trop de tentatives, veuillez réessayer plus tard' },
      });
