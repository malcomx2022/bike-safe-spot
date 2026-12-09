import { createHash, randomBytes } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { prisma } from '../prisma.js';
import { env } from '../env.js';

/** SHA-256 of the raw token — only the hash is persisted, never the token itself. */
function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Creates a single-use password-reset token for a user and returns the RAW token
 * (to embed in the emailed link). Only its hash is stored. Returns null when a token
 * was already issued within the resend cooldown, so callers skip sending another email
 * (throttles mailbox flooding via repeated forgot-password requests — D / DoS).
 */
export async function createPasswordResetToken(userId: string): Promise<string | null> {
  const recent = await prisma.passwordResetToken.findFirst({
    where: { userId, createdAt: { gt: new Date(Date.now() - env.emailResendCooldownMs) } },
  });
  if (recent) return null;

  const raw = randomBytes(32).toString('hex');
  await prisma.passwordResetToken.create({
    data: {
      userId,
      tokenHash: hashToken(raw),
      expiresAt: new Date(Date.now() + env.passwordResetTtlMs),
    },
  });
  return raw;
}

/**
 * Validates a raw reset token. Returns the owning userId if it exists, is unused
 * and unexpired; otherwise null (callers surface a generic error to avoid leaking
 * which tokens exist).
 */
export async function verifyPasswordResetToken(raw: string): Promise<string | null> {
  const record = await prisma.passwordResetToken.findUnique({ where: { tokenHash: hashToken(raw) } });
  if (!record || record.usedAt || record.expiresAt <= new Date()) return null;
  return record.userId;
}

/**
 * Lot AD (S4) : prise atomique d'un lien — passe `used_at` seulement s'il est encore libre et
 * valable, puis périme les autres liens du compte. Deux envois simultanés du même lien : un seul
 * réussit (l'autre reçoit null). À appeler dans la transaction qui change le mot de passe.
 */
export async function claimPasswordResetToken(tx: Prisma.TransactionClient, raw: string): Promise<string | null> {
  const tokenHash = hashToken(raw);
  const now = new Date();
  const claim = await tx.passwordResetToken.updateMany({
    where: { tokenHash, usedAt: null, expiresAt: { gt: now } },
    data: { usedAt: now },
  });
  if (claim.count === 0) return null;
  const record = await tx.passwordResetToken.findUnique({ where: { tokenHash }, select: { userId: true } });
  if (!record) return null;
  await tx.passwordResetToken.updateMany({ where: { userId: record.userId, usedAt: null }, data: { usedAt: now } });
  return record.userId;
}

/** Marks all of a user's outstanding reset tokens used (invalidates the whole set). */
export async function consumePasswordResetTokens(userId: string): Promise<void> {
  await prisma.passwordResetToken.updateMany({
    where: { userId, usedAt: null },
    data: { usedAt: new Date() },
  });
}
