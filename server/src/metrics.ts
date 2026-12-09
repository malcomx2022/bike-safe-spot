import { createHash, timingSafeEqual } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import client from 'prom-client';
import { env } from './env.js';

// Single registry for the whole process. Default metrics (process CPU/memory, GC,
// event-loop lag) are collected outside the test env to avoid lingering timers.
export const registry = new client.Registry();
registry.setDefaultLabels({ app: 'bikeconciergerie-api' });
if (env.nodeEnv !== 'test') {
  client.collectDefaultMetrics({ register: registry });
}

const httpRequestsTotal = new client.Counter({
  name: 'http_requests_total',
  help: 'Total HTTP requests handled, by method, route and status code.',
  labelNames: ['method', 'route', 'status_code'] as const,
  registers: [registry],
});

const httpRequestDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request duration in seconds, by method, route and status code.',
  labelNames: ['method', 'route', 'status_code'] as const,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [registry],
});

/**
 * Resolves a low-cardinality route label from the matched Express route (e.g.
 * `/api/reservations/:id/cancel`), falling back to `unmatched` for 404s. Using the
 * route pattern rather than the raw URL keeps id/UUID paths from exploding labels.
 */
function routeLabel(req: Request): string {
  const base = req.baseUrl || '';
  const path = req.route?.path;
  if (path) return `${base}${path}` || '/';
  return base || 'unmatched';
}

/** Times each request and records the counter + duration histogram on completion. */
export function metricsMiddleware(req: Request, res: Response, next: NextFunction): void {
  const end = httpRequestDuration.startTimer();
  res.on('finish', () => {
    const labels = { method: req.method, route: routeLabel(req), status_code: String(res.statusCode) };
    end(labels);
    httpRequestsTotal.inc(labels);
  });
  next();
}

/** Comparaison à temps constant (le jeton ne se devine pas caractère par caractère). */
export function sameToken(given: string | undefined, expected: string): boolean {
  if (!given) return false;
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * GET /metrics handler — Prometheus text exposition.
 * Lot B : en production, `/metrics` est **fermé** (404) tant que `METRICS_TOKEN` n'est pas
 * défini — les routes, volumes et erreurs ne sont jamais publics par oubli. Hors production,
 * sans jeton, il reste ouvert (dev, CI). Le jeton se passe en `Authorization: Bearer`.
 */
export async function metricsHandler(req: Request, res: Response): Promise<void> {
  if (env.metricsToken) {
    const auth = req.headers.authorization;
    // Lot AA : le jeton ne passe plus dans l'adresse (`?token=`) : il finissait dans les journaux
    // d'accès du proxy. Prometheus l'envoie en en-tête (`authorization` / `bearer_token_file`).
    const token = auth?.startsWith('Bearer ') ? auth.slice(7) : undefined;
    if (!sameToken(token, env.metricsToken)) {
      res.status(401).json({ error: 'Non autorisé' });
      return;
    }
  } else if (env.nodeEnv === 'production') {
    res.status(404).json({ error: 'Not found' });
    return;
  }
  res.setHeader('Content-Type', registry.contentType);
  res.end(await registry.metrics());
}
