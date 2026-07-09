import type { RequestHandler } from 'express';
import { randomUUID } from 'node:crypto';
import { env } from '../env.js';

/**
 * Assigns a request id (honouring an inbound `x-request-id`), echoes it back,
 * and emits one structured JSON access log per request. Logging is skipped under
 * NODE_ENV=test to keep the test output clean.
 */
export const requestContext: RequestHandler = (req, res, next) => {
  const id = req.header('x-request-id') || randomUUID();
  res.setHeader('x-request-id', id);
  (req as { requestId?: string }).requestId = id;

  if (env.nodeEnv === 'test') return next();

  const start = Date.now();
  res.on('finish', () => {
    // eslint-disable-next-line no-console
    console.log(
      JSON.stringify({
        level: res.statusCode >= 500 ? 'error' : 'info',
        msg: 'request',
        id,
        method: req.method,
        path: req.originalUrl.split('?')[0],
        status: res.statusCode,
        duration_ms: Date.now() - start,
      }),
    );
  });
  next();
};
