import type { NextFunction, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { ZodError, z } from 'zod';
import { ApiError } from '../http.js';
import { logger } from '../logger.js';

/** Central error handler — normalizes ApiError, Zod and Prisma errors into JSON. */
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof ApiError) {
    return res.status(err.status).json({ error: err.message });
  }

  if (err instanceof ZodError) {
    return res.status(400).json({
      error: err.issues[0]?.message ?? 'Données invalides',
      details: z.flattenError(err),
    });
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      return res.status(409).json({ error: 'Cette ressource existe déjà' });
    }
    if (err.code === 'P2025') {
      return res.status(404).json({ error: 'Ressource introuvable' });
    }
    return res.status(400).json({ error: 'Erreur de base de données' });
  }

  logger.error('unhandled_error', {
    id: (req as { requestId?: string }).requestId,
    method: req.method,
    path: req.originalUrl.split('?')[0],
    error: err instanceof Error ? err.message : String(err),
    stack: err instanceof Error ? err.stack : undefined,
  });
  return res.status(500).json({ error: 'Erreur interne du serveur' });
}
