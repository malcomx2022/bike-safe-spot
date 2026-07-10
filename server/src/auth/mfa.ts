import { createHash } from 'node:crypto';
import { prisma } from '../prisma.js';
import { verifyTotp } from './totp.js';

/** Normalises then SHA-256-hashes a recovery code (only the hash is stored). */
function hashCode(code: string): string {
  return createHash('sha256').update(code.trim().toLowerCase()).digest('hex');
}

/** Replaces a user's recovery codes with the given set (stored hashed). */
export async function storeRecoveryCodes(userId: string, codes: string[]): Promise<void> {
  await prisma.$transaction([
    prisma.mfaRecoveryCode.deleteMany({ where: { userId } }),
    prisma.mfaRecoveryCode.createMany({ data: codes.map((c) => ({ userId, codeHash: hashCode(c) })) }),
  ]);
}

/**
 * Verifies a login MFA code for a user: a valid current TOTP, or an unused recovery
 * code (which is consumed on success). Returns false when MFA isn't configured.
 */
export async function verifyMfaCode(user: { id: string; totpSecret: string | null }, code: string): Promise<boolean> {
  if (!user.totpSecret || !code) return false;
  if (verifyTotp(user.totpSecret, code.trim())) return true;

  const rec = await prisma.mfaRecoveryCode.findFirst({
    where: { userId: user.id, codeHash: hashCode(code), usedAt: null },
  });
  if (rec) {
    await prisma.mfaRecoveryCode.update({ where: { id: rec.id }, data: { usedAt: new Date() } });
    return true;
  }
  return false;
}
