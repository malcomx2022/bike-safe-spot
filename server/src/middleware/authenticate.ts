import type { NextFunction, Request, Response } from 'express';
import { ApiError } from '../http.js';
import { verifyAccessToken } from '../auth/tokens.js';

/**
 * Verifies the `Authorization: Bearer <token>` header and attaches the
 * authenticated user to `req.user`. Rejects with 401 when missing/invalid.
 * Replaces the implicit auth that Supabase performed via RLS + JWT.
 */
export function authenticate(req: Request, _res: Response, next: NextFunction) {
  const header = req.header('authorization');
  if (!header?.startsWith('Bearer ')) {
    throw new ApiError(401, 'Authentification requise');
  }

  const token = header.slice('Bearer '.length).trim();
  try {
    const payload = verifyAccessToken(token);
    req.user = { id: payload.sub, email: payload.email, role: payload.role };
    next();
  } catch {
    throw new ApiError(401, 'Session invalide ou expirée');
  }
}

/** Like `authenticate`, but does not fail when no token is present. */
export function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.header('authorization');
  if (!header?.startsWith('Bearer ')) {
    return next();
  }
  const token = header.slice('Bearer '.length).trim();
  try {
    const payload = verifyAccessToken(token);
    req.user = { id: payload.sub, email: payload.email, role: payload.role };
  } catch {
    // ignore invalid token in optional mode
  }
  next();
}
