import { prisma } from '../prisma.js';
import { env } from '../env.js';
import { ApiError } from '../http.js';
import { recordAudit } from '../audit.js';
import { verifyPassword } from './password.js';

/**
 * Compte un échec d'authentification (mot de passe ou second facteur) et verrouille le
 * compte au seuil. L'incrément est fait en base, pour que des tentatives simultanées
 * comptent toutes. Retourne true si cet échec vient de verrouiller le compte.
 */
export async function countLoginFailure(user: { id: string }): Promise<boolean> {
  const { failedLoginAttempts } = await prisma.user.update({
    where: { id: user.id },
    data: { failedLoginAttempts: { increment: 1 } },
    select: { failedLoginAttempts: true },
  });
  if (failedLoginAttempts < env.authMaxFailedAttempts) return false;
  await prisma.user.update({
    where: { id: user.id },
    data: { failedLoginAttempts: 0, lockedUntil: new Date(Date.now() + env.authLockDurationMs) },
  });
  return true;
}

export const LOCKED_MESSAGE = 'Compte temporairement verrouillé suite à trop de tentatives. Réessayez plus tard.';

type ReauthUser = { id: string; passwordHash: string; lockedUntil: Date | null };

/**
 * Lot B — vérification d'un facteur (mot de passe, code 2FA) demandée à un utilisateur
 * **déjà connecté** : changement de mot de passe, activation / désactivation de la 2FA,
 * effacement du compte. Ces vérifications partagent le compteur de la connexion : une
 * session volée ne permet pas d'essayer des mots de passe sans fin, et le verrouillage
 * (423) s'applique ici comme à `/auth/login`.
 *
 * `check` fait la vérification ; un échec est compté, tracé (`auth.login_failed`, motif
 * `reauth_<context>`), et l'appelant reçoit `failure` (statut et message inchangés pour l'UI).
 */
export async function assertFactor(
  user: ReauthUser,
  check: () => Promise<boolean>,
  opts: { context: string; ip?: string | null; failure: ApiError },
): Promise<void> {
  if (user.lockedUntil && user.lockedUntil > new Date()) throw new ApiError(423, LOCKED_MESSAGE);
  // Un succès ne remet pas le compteur à zéro (seule une connexion complète le fait) : sinon,
  // sur `/mfa/disable`, le bon mot de passe effacerait à chaque essai l'échec du code 2FA
  // deviné juste après, et le verrouillage ne viendrait jamais.
  if (await check()) return;
  const locked = await countLoginFailure(user);
  await recordAudit({
    actorId: user.id,
    action: 'auth.login_failed',
    targetType: 'auth',
    targetId: user.id,
    metadata: { reason: `reauth_${opts.context}` },
    ip: opts.ip ?? null,
  });
  if (locked) {
    await recordAudit({
      actorId: user.id,
      action: 'auth.account_locked',
      targetType: 'auth',
      targetId: user.id,
      metadata: { reason: `reauth_${opts.context}` },
      ip: opts.ip ?? null,
    });
    throw new ApiError(423, LOCKED_MESSAGE);
  }
  throw opts.failure;
}

/** Mot de passe actuel d'un utilisateur connecté, sous le verrouillage commun. */
export function assertCurrentPassword(
  user: ReauthUser,
  password: string,
  opts: { context: string; ip?: string | null; failure: ApiError },
): Promise<void> {
  return assertFactor(user, () => verifyPassword(password, user.passwordHash), opts);
}

/**
 * Lot S : une adresse sans compte se « verrouille » comme un compte réel — après
 * `AUTH_MAX_FAILED_ATTEMPTS` échecs dans la durée de verrouillage, la connexion répond 423. Sans
 * cela, le 423 n'arrivait qu'aux comptes existants et trahissait leur existence. Les échecs sont
 * lus au journal d'audit (`auth.login_failed`, raison `unknown_email`), sans table de plus.
 */
export async function unknownEmailLocked(email: string, now: Date = new Date()): Promise<boolean> {
  const failures = await prisma.auditLog.count({
    where: {
      action: 'auth.login_failed',
      actorId: null,
      createdAt: { gt: new Date(now.getTime() - env.authLockDurationMs) },
      AND: [
        { metadata: { path: ['email'], equals: email } },
        { metadata: { path: ['reason'], equals: 'unknown_email' } },
      ],
    },
  });
  return failures >= env.authMaxFailedAttempts;
}
