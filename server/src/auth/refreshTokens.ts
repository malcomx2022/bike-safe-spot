import { createHash, randomUUID } from 'node:crypto';
import { prisma } from '../prisma.js';
import { closeUserStreams } from '../events.js';
import { ApiError } from '../http.js';
import { signRefreshToken, verifyRefreshToken } from './tokens.js';
import { markActive } from '../inactivity.js';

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
  // Lot AK (D5) : une session ouverte garde le compte actif (et retire un avertissement).
  await markActive(userId);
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
    // Lot W : le jeton a été révoqué entre la lecture et la prise. Tourné par une autre
    // présentation ⇒ réutilisation, toute la famille tombe ; révoqué par une déconnexion
    // simultanée ⇒ simple refus (sinon se déconnecter fermait la session de tous les appareils).
    const after = await prisma.refreshToken.findUnique({ where: { id: jti }, select: { replacedById: true } });
    if (after?.replacedById) await revokeAllForUser(userId);
    throw new ApiError(401, 'Session révoquée, veuillez vous reconnecter');
  }
  await markActive(userId);
  return { userId, token: newToken };
}

/** Successeurs suivis au plus à la déconnexion (une session ne tourne pas sans fin). */
const MAX_SUCCESSORS = 20;

/**
 * Revokes a single refresh token (best-effort logout). Silent if unknown/invalid.
 * Lot W : si le jeton présenté a déjà tourné (rafraîchissement parti juste avant la
 * déconnexion), ses successeurs sont révoqués aussi — sinon la session de cet appareil
 * survivait à « Se déconnecter ». Retourne l'id du compte quand le jeton est reconnu.
 */
export async function revokeRefreshToken(presented: string): Promise<string | null> {
  let payload: { sub: string; jti: string };
  try {
    payload = verifyRefreshToken(presented);
  } catch {
    return null;
  }
  if (!payload.jti) return null;
  const record = await prisma.refreshToken.findUnique({ where: { id: payload.jti } });
  if (!record || record.userId !== payload.sub || record.tokenHash !== hashToken(presented)) return null;
  const ids = [record.id];
  let next = record.replacedById;
  while (next && ids.length < MAX_SUCCESSORS) {
    ids.push(next);
    const successor = await prisma.refreshToken.findUnique({ where: { id: next }, select: { replacedById: true } });
    next = successor?.replacedById ?? null;
  }
  await prisma.refreshToken.updateMany({
    where: { id: { in: ids }, userId: record.userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return record.userId;
}

/**
 * Revokes all of a user's active refresh tokens (password change / reset, suspension, reuse).
 * Lot W : les abonnements push du compte partent avec ses sessions — sinon un appareil
 * déconnecté (voleur de session compris) recevait encore le lieu et l'heure de dépôt des
 * vélos. `keepPushSubscriptions` : seul un changement de second facteur, fait par qui vient
 * de prouver mot de passe et code, garde les appareils inscrits.
 */
export async function revokeAllForUser(
  userId: string,
  opts: { keepPushSubscriptions?: boolean } = {},
): Promise<void> {
  await prisma.refreshToken.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (!opts.keepPushSubscriptions) {
    await prisma.pushSubscription.deleteMany({ where: { userId } });
  }
  // Lot N : un flux SSE ouvert avec un ticket survivait à la révocation des sessions.
  closeUserStreams(userId);
}
