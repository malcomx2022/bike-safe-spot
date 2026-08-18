import type { NextFunction, Request, Response } from 'express';
import { ApiError } from '../http.js';
import { verifyAccessToken } from '../auth/tokens.js';
import { prisma } from '../prisma.js';

/**
 * Suspension must take effect immediately, not when the 15-minute access token
 * expires, so every authenticated request checks the account is still active.
 * One indexed primary-key lookup on a request that already hits the database.
 */
async function assertActive(userId: string): Promise<boolean> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { isActive: true } });
  return user?.isActive ?? false;
}

/**
 * Verifies the `Authorization: Bearer <token>` header and attaches the
 * authenticated user to `req.user`. Rejects with 401 when missing/invalid.
 * Replaces the implicit auth that Supabase performed via RLS + JWT.
 */
export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  const header = req.header('authorization');
  if (!header?.startsWith('Bearer ')) {
    return next(new ApiError(401, 'Authentification requise'));
  }

  const token = header.slice('Bearer '.length).trim();
  let payload: ReturnType<typeof verifyAccessToken>;
  try {
    payload = verifyAccessToken(token);
  } catch {
    return next(new ApiError(401, 'Session invalide ou expirée'));
  }
  try {
    if (!(await assertActive(payload.sub))) {
      return next(new ApiError(403, 'Compte suspendu'));
    }
  } catch (err) {
    return next(err);
  }
  req.user = { id: payload.sub, email: payload.email, role: payload.role };
  next();
}

/** Like `authenticate`, but does not fail when no token is present. */
export async function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.header('authorization');
  if (!header?.startsWith('Bearer ')) {
    return next();
  }
  const token = header.slice('Bearer '.length).trim();
  try {
    const payload = verifyAccessToken(token);
    // A suspended account is simply treated as anonymous here.
    if (await assertActive(payload.sub)) {
      req.user = { id: payload.sub, email: payload.email, role: payload.role };
    }
  } catch {
    // ignore invalid token in optional mode
  }
  next();
}
