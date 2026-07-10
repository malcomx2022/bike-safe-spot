import type { RequestHandler } from 'express';
import { randomUUID } from 'node:crypto';
import { logger } from '../logger.js';

/**
 * Assigns a request id (honouring an inbound `x-request-id`), echoes it back,
 * and emits one structured access log per request (trace-correlated via the logger).
 * The logger is silent under NODE_ENV=test to keep the test output clean.
 */
export const requestContext: RequestHandler = (req, res, next) => {
  const id = req.header('x-request-id') || randomUUID();
  res.setHeader('x-request-id', id);
  (req as { requestId?: string }).requestId = id;

  const start = Date.now();
  res.on('finish', () => {
    const fields = {
      id,
      method: req.method,
      path: req.originalUrl.split('?')[0],
      status: res.statusCode,
      duration_ms: Date.now() - start,
    };
    if (res.statusCode >= 500) logger.error('request', fields);
    else logger.info('request', fields);
  });
  next();
};
