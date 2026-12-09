import type { NextFunction, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { ZodError, z } from 'zod';
import { ApiError } from '../http.js';
import { logger } from '../logger.js';

const SERVICE_UNAVAILABLE = 'Service momentanément indisponible, réessayez dans un instant';

/**
 * Lot AE (E5) : erreurs Prisma qui ne disent rien de la requête mais de la charge du moment.
 * P2024 : aucune connexion libre dans le pool (`connection_limit`, `pool_timeout`) ;
 * P2028 : transaction interactive expirée ou fermée ; P2034 : conflit d'écriture ou interblocage
 * (transaction sérialisable) — la même requête rejouée passe.
 */
export const TRANSIENT_DB_ERRORS: Record<string, { status: number; message: string }> = {
  P2024: { status: 503, message: SERVICE_UNAVAILABLE },
  P2028: { status: 503, message: SERVICE_UNAVAILABLE },
  P2034: { status: 409, message: 'Opération concurrente en cours, réessayez' },
};

function requestContext(req: Request) {
  return {
    id: (req as { requestId?: string }).requestId,
    method: req.method,
    path: req.originalUrl.split('?')[0],
  };
}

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
    // Lot AE (E5) : une panne de la base (pool épuisé, transaction expirée, conflit de
    // sérialisation) répondait 400 sans trace — l'exploitant ne la voyait pas et le client la
    // prenait pour une saisie refusée. Elle est journalisée et répond 503 / 409 « réessayez ».
    const transient = TRANSIENT_DB_ERRORS[err.code];
    logger.error('db_error', {
      ...requestContext(req),
      code: err.code,
      error: err.message,
    });
    if (transient) return res.status(transient.status).json({ error: transient.message });
    return res.status(400).json({ error: 'Erreur de base de données' });
  }

  if (err instanceof Prisma.PrismaClientInitializationError) {
    logger.error('db_unavailable', { ...requestContext(req), error: err.message });
    return res.status(503).json({ error: SERVICE_UNAVAILABLE });
  }

  logger.error('unhandled_error', {
    ...requestContext(req),
    error: err instanceof Error ? err.message : String(err),
    stack: err instanceof Error ? err.stack : undefined,
  });
  return res.status(500).json({ error: 'Erreur interne du serveur' });
}
