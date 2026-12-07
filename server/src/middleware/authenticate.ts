import type { NextFunction, Request, Response } from 'express';
import type { Role } from '@prisma/client';
import { ApiError } from '../http.js';
import { verifyAccessToken } from '../auth/tokens.js';
import { primaryRole } from '../auth/roles.js';
import { prisma } from '../prisma.js';

/**
 * Suspension must take effect immediately, not when the 15-minute access token
 * expires, so every authenticated request checks the account is still active.
 * One indexed primary-key lookup on a request that already hits the database.
 *
 * The role is read from that same row rather than from the token, for the same
 * reason: an admin demoted by another admin kept full admin access until their
 * access token expired, and a promotion did nothing until the next refresh.
 * `roles` is a small one-to-few relation on a lookup that already happens.
 */
async function currentAccount(
  userId: string,
  issuedAt?: number,
): Promise<{ isActive: boolean; role: Role } | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { isActive: true, passwordChangedAt: true, roles: { select: { role: true } } },
  });
  if (!user) return null;
  // Lot N : un changement (ou une réinitialisation) du mot de passe coupe aussi les jetons
  // d'accès déjà émis, pas seulement les sessions de rafraîchissement — sinon un jeton volé
  // restait valable jusqu'à son expiration. `iat` est en secondes : un jeton émis dans la même
  // seconde que le changement (celui que la réponse renvoie) reste valable.
  if (user.passwordChangedAt && issuedAt != null && issuedAt < Math.floor(user.passwordChangedAt.getTime() / 1000)) {
    return null;
  }
  return { isActive: user.isActive, role: primaryRole(user.roles) };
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
  let account: Awaited<ReturnType<typeof currentAccount>>;
  try {
    account = await currentAccount(payload.sub, payload.iat);
  } catch (err) {
    return next(err);
  }
  if (!account) {
    return next(new ApiError(401, 'Session invalide ou expirée'));
  }
  if (!account.isActive) {
    return next(new ApiError(403, 'Compte suspendu'));
  }
  req.user = { id: payload.sub, email: payload.email, role: account.role };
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
    const account = await currentAccount(payload.sub, payload.iat);
    if (account?.isActive) {
      req.user = { id: payload.sub, email: payload.email, role: account.role };
    }
  } catch {
    // ignore invalid token in optional mode
  }
  next();
}
