import { prisma } from '../prisma.js';
import { env } from '../env.js';
import { ApiError } from '../http.js';
import { recordAudit } from '../audit.js';
import { verifyPassword } from './password.js';

/** Pas de verrouillage en cours (aucun, ou expiré) — condition des écritures du compteur. */
const notLocked = (now: Date) => ({ OR: [{ lockedUntil: null }, { lockedUntil: { lte: now } }] });

/**
 * Lot AH (S1) — réserve une tentative **avant** de vérifier le secret. L'incrément est conditionnel
 * et atomique : compte non verrouillé et moins de `AUTH_MAX_FAILED_ATTEMPTS` tentatives comptées.
 * Avant, le verrouillage n'était lu qu'au début de la requête : des essais lancés ensemble passaient
 * tous la garde et étaient tous vérifiés (au-delà du seuil), et un bon mot de passe trouvé parmi
 * eux ouvrait la session même si le compte venait d'être verrouillé. Désormais au plus le seuil
 * d'essais est vérifié avant le verrouillage, simultanés ou non.
 *
 * Retourne false si le compte est verrouillé (l'appelant répond 423). Un compteur resté au seuil
 * sans verrou (essais en vol, ou processus arrêté entre la réservation et la fin de l'essai) est
 * alors transformé en verrou ordinaire, qui expire : jamais de compte bloqué sans fin.
 */
export async function reserveLoginAttempt(userId: string, now: Date = new Date()): Promise<boolean> {
  const { count } = await prisma.user.updateMany({
    where: { id: userId, failedLoginAttempts: { lt: env.authMaxFailedAttempts }, ...notLocked(now) },
    data: { failedLoginAttempts: { increment: 1 } },
  });
  if (count === 1) return true;
  await lockIfSaturated(userId, now);
  return false;
}

/** Pose le verrou si le seuil est atteint et qu'aucun verrou n'est en cours. True si posé ici. */
async function lockIfSaturated(userId: string, now: Date): Promise<boolean> {
  const { count } = await prisma.user.updateMany({
    where: { id: userId, failedLoginAttempts: { gte: env.authMaxFailedAttempts }, ...notLocked(now) },
    data: { failedLoginAttempts: 0, lockedUntil: new Date(now.getTime() + env.authLockDurationMs) },
  });
  return count === 1;
}

/**
 * Échec d'une tentative réservée : elle reste comptée ; au seuil, le compte est verrouillé.
 * Retourne true si cet échec vient de verrouiller le compte.
 */
export function countLoginFailure(user: { id: string }, now: Date = new Date()): Promise<boolean> {
  return lockIfSaturated(user.id, now);
}

/** Succès d'une vérification réservée qui ne remet pas le compteur à zéro : rend sa place. */
export async function releaseLoginAttempt(userId: string): Promise<void> {
  await prisma.user.updateMany({
    where: { id: userId, failedLoginAttempts: { gt: 0 } },
    data: { failedLoginAttempts: { decrement: 1 } },
  });
}

/** Connexion complète réussie : compteur et verrou remis à zéro. */
export async function clearLoginFailures(userId: string): Promise<void> {
  await prisma.user.update({ where: { id: userId }, data: { failedLoginAttempts: 0, lockedUntil: null } });
}

export const LOCKED_MESSAGE = 'Compte temporairement verrouillé suite à trop de tentatives. Réessayez plus tard.';

type ReauthUser = { id: string; passwordHash: string };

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
  // Lot AH : la tentative est réservée avant la vérification (verrou relu en base, pas sur la
  // ligne lue par l'appelant) — des essais simultanés ne dépassent pas le seuil.
  if (!(await reserveLoginAttempt(user.id))) throw new ApiError(423, LOCKED_MESSAGE);
  // Un succès ne remet pas le compteur à zéro (seule une connexion complète le fait) : sinon,
  // sur `/mfa/disable`, le bon mot de passe effacerait à chaque essai l'échec du code 2FA
  // deviné juste après, et le verrouillage ne viendrait jamais. Il rend seulement sa réservation.
  let ok: boolean;
  try {
    ok = await check();
  } catch (err) {
    await releaseLoginAttempt(user.id);
    throw err;
  }
  if (ok) {
    await releaseLoginAttempt(user.id);
    return;
  }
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

/** Dernier verrouillage d'une adresse sans compte (lot W : marque `auth.account_locked`). */
async function lastUnknownEmailLock(email: string): Promise<Date | null> {
  const row = await prisma.auditLog.findFirst({
    where: { action: 'auth.account_locked', actorId: null, metadata: { path: ['email'], equals: email } },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  return row?.createdAt ?? null;
}

/**
 * Lot S : une adresse sans compte se « verrouille » comme un compte réel, sinon le 423
 * n'arrivait qu'aux comptes existants et trahissait leur existence.
 * Lot W : même règle que le compteur d'un compte (`countLoginFailure`), sans fenêtre de temps —
 * le seuil atteint pose une marque `auth.account_locked` (sans auteur), et l'adresse reste
 * verrouillée `AUTH_LOCK_DURATION_MS` après elle. Avant, seuls les échecs rapprochés comptaient :
 * une attaque lente verrouillait un vrai compte mais jamais une adresse inconnue.
 */
export async function unknownEmailLocked(email: string, now: Date = new Date()): Promise<boolean> {
  const lockedAt = await lastUnknownEmailLock(email);
  return lockedAt != null && lockedAt.getTime() > now.getTime() - env.authLockDurationMs;
}

/**
 * Lot W : compte un échec sur une adresse sans compte (déjà tracé `unknown_email`) ; au seuil,
 * pose la marque de verrouillage. Les échecs comptent depuis la dernière marque, comme le
 * compteur d'un compte remis à zéro par le verrouillage.
 */
export async function countUnknownEmailFailure(email: string, ip?: string | null): Promise<void> {
  const since = await lastUnknownEmailLock(email);
  const failures = await prisma.auditLog.count({
    where: {
      action: 'auth.login_failed',
      actorId: null,
      ...(since ? { createdAt: { gt: since } } : {}),
      AND: [
        { metadata: { path: ['email'], equals: email } },
        { metadata: { path: ['reason'], equals: 'unknown_email' } },
      ],
    },
  });
  if (failures < env.authMaxFailedAttempts) return;
  await recordAudit({
    actorId: null,
    action: 'auth.account_locked',
    targetType: 'auth',
    targetId: null,
    metadata: { email },
    ip: ip ?? null,
  });
}
