import { createHash } from 'node:crypto';
import { prisma } from '../prisma.js';
import { matchTotpCounter } from './totp.js';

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
 * Anti-rejeu (P1-16) : un pas TOTP n'est accepté qu'une fois, et jamais après un pas plus
 * récent. La prise est atomique : deux requêtes portant le même code n'en font passer qu'une.
 */
async function claimTotpStep(userId: string, step: number): Promise<boolean> {
  const claim = await prisma.user.updateMany({
    where: { id: userId, OR: [{ lastTotpStep: null }, { lastTotpStep: { lt: step } }] },
    data: { lastTotpStep: step },
  });
  return claim.count === 1;
}

/** Vérifie un code TOTP et le consomme : le même code ne repassera pas. */
export async function consumeTotp(user: { id: string; totpSecret: string | null }, code: string): Promise<boolean> {
  if (!user.totpSecret || !code) return false;
  const step = matchTotpCounter(user.totpSecret, code.trim());
  return step !== null && claimTotpStep(user.id, step);
}

/**
 * Verifies a login MFA code for a user: a valid, not yet used TOTP, or an unused recovery
 * code (which is consumed on success). Returns false when MFA isn't configured.
 */
export async function verifyMfaCode(user: { id: string; totpSecret: string | null }, code: string): Promise<boolean> {
  if (!user.totpSecret || !code) return false;
  // Un code à 6 chiffres est un TOTP : valide et neuf, ou refusé (un rejeu ne retombe pas
  // sur les codes de secours, qui ont un autre format).
  if (/^\d{6}$/.test(code.trim())) return consumeTotp(user, code);

  // Lot B : prise atomique (`usedAt: null` dans la condition) — deux requêtes simultanées
  // portant le même code de secours n'en font passer qu'une.
  const claim = await prisma.mfaRecoveryCode.updateMany({
    where: { userId: user.id, codeHash: hashCode(code), usedAt: null },
    data: { usedAt: new Date() },
  });
  return claim.count > 0;
}
