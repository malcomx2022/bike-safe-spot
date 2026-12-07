import { createHash, randomUUID } from 'node:crypto';
import { prisma } from '../prisma.js';
import { closeUserStreams } from '../events.js';
import { ApiError } from '../http.js';
import { signRefreshToken, verifyRefreshToken } from './tokens.js';

/** SHA-256 of the raw token — only the hash is persisted, never the token itself. */
function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Issues a fresh refresh token and records it (used at signup/login). */
export async function issueRefreshToken(userId: string, ip?: string | null): Promise<string> {
  const jti = randomUUID();
  const token = signRefreshToken(userId, jti);
  const { exp } = verifyRefreshToken(token);
  await prisma.refreshToken.create({
    data: {
      id: jti,
      userId,
      tokenHash: hashToken(token),
      expiresAt: new Date(exp * 1000),
      createdByIp: ip ?? null,
    },
  });
  return token;
}

/**
 * Validates and rotates a refresh token: the presented token is revoked and a new
 * one issued (one-time use). Presenting a token that was already rotated is treated as
 * reuse/theft and revokes every active token of that user.
 */
export async function rotateRefreshToken(
  presented: string,
  ip?: string | null,
): Promise<{ userId: string; token: string }> {
  let payload: { sub: string; jti: string };
  try {
    payload = verifyRefreshToken(presented);
  } catch {
    throw new ApiError(401, 'Refresh token invalide ou expiré');
  }
  const { sub: userId, jti } = payload;
  if (!jti) throw new ApiError(401, 'Refresh token invalide');

  const record = await prisma.refreshToken.findUnique({ where: { id: jti } });
  if (!record || record.userId !== userId || record.tokenHash !== hashToken(presented)) {
    throw new ApiError(401, 'Refresh token invalide');
  }
  if (record.revokedAt) {
    // Reuse of a rotated token → likely theft. Revoke the whole family.
    // Un jeton révoqué sans avoir tourné (déconnexion, changement de mot de passe ou de
    // second facteur) est simplement refusé : sinon l'appareil qu'on vient de déconnecter
    // fermerait, à sa prochaine tentative, la session de celui qui a agi.
    if (record.replacedById) await revokeAllForUser(userId);
    throw new ApiError(401, 'Session révoquée, veuillez vous reconnecter');
  }
  if (record.expiresAt <= new Date()) {
    throw new ApiError(401, 'Refresh token expiré');
  }

  const newJti = randomUUID();
  const newToken = signRefreshToken(userId, newJti);
  const { exp } = verifyRefreshToken(newToken);
  // Lot S : prise atomique du jeton présenté (`revokedAt: null`). Deux présentations
  // simultanées passaient toutes les deux la lecture ci-dessus et créaient deux sessions ;
  // désormais une seule tourne, l'autre est une réutilisation (révocation de la famille).
  const rotated = await prisma.$transaction(async (tx) => {
    const claim = await tx.refreshToken.updateMany({
      where: { id: jti, revokedAt: null },
      data: { revokedAt: new Date(), replacedById: newJti },
    });
    if (claim.count === 0) return false;
    await tx.refreshToken.create({
      data: {
        id: newJti,
        userId,
        tokenHash: hashToken(newToken),
        expiresAt: new Date(exp * 1000),
        createdByIp: ip ?? null,
      },
    });
    return true;
  });
  if (!rotated) {
    await revokeAllForUser(userId);
    throw new ApiError(401, 'Session révoquée, veuillez vous reconnecter');
  }
  return { userId, token: newToken };
}

/** Revokes a single refresh token (best-effort logout). Silent if unknown/invalid. */
export async function revokeRefreshToken(presented: string): Promise<void> {
  let jti: string;
  try {
    jti = verifyRefreshToken(presented).jti;
  } catch {
    return;
  }
  if (!jti) return;
  await prisma.refreshToken.updateMany({
    where: { id: jti, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

/** Revokes all of a user's active refresh tokens (password change / logout-all). */
export async function revokeAllForUser(userId: string): Promise<void> {
  await prisma.refreshToken.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  // Lot N : un flux SSE ouvert avec un ticket survivait à la révocation des sessions.
  closeUserStreams(userId);
}
