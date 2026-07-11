import { createHash, randomBytes } from 'node:crypto';
import { prisma } from '../prisma.js';
import { env } from '../env.js';

/** SHA-256 of the raw token — only the hash is persisted, never the token itself. */
function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Creates a single-use email-verification token for a user and returns the RAW token
 * (to embed in the emailed link). Only its hash is stored. Returns null when a token was
 * already issued within the resend cooldown, so callers skip sending another email
 * (throttles mailbox flooding via repeated resend-verification requests — D / DoS).
 */
export async function createEmailVerificationToken(userId: string): Promise<string | null> {
  const recent = await prisma.emailVerificationToken.findFirst({
    where: { userId, createdAt: { gt: new Date(Date.now() - env.emailResendCooldownMs) } },
  });
  if (recent) return null;

  const raw = randomBytes(32).toString('hex');
  await prisma.emailVerificationToken.create({
    data: {
      userId,
      tokenHash: hashToken(raw),
      expiresAt: new Date(Date.now() + env.emailVerificationTtlMs),
    },
  });
  return raw;
}

/**
 * Validates a raw verification token. Returns the owning userId if it exists, is
 * unused and unexpired; otherwise null.
 */
export async function verifyEmailVerificationToken(raw: string): Promise<string | null> {
  const record = await prisma.emailVerificationToken.findUnique({ where: { tokenHash: hashToken(raw) } });
  if (!record || record.usedAt || record.expiresAt <= new Date()) return null;
  return record.userId;
}

/** Marks all of a user's outstanding verification tokens used. */
export async function consumeEmailVerificationTokens(userId: string): Promise<void> {
  await prisma.emailVerificationToken.updateMany({
    where: { userId, usedAt: null },
    data: { usedAt: new Date() },
  });
}
