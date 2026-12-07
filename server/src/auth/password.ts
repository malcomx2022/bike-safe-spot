import bcrypt from 'bcryptjs';

const SALT_ROUNDS = 10;

export function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, SALT_ROUNDS);
}

export function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

let dummyHash: Promise<string> | null = null;

/**
 * Lot S : compare le mot de passe au hash du compte, ou à un hash factice quand l'adresse est
 * inconnue — la connexion prend le même temps dans les deux cas (sinon l'écart de bcrypt dit si
 * un compte existe). Toujours faux sans compte.
 */
export async function verifyPasswordOrDummy(plain: string, hash: string | null | undefined): Promise<boolean> {
  if (hash) return verifyPassword(plain, hash);
  dummyHash ??= hashPassword(`dummy-${Math.random()}`);
  await verifyPassword(plain, await dummyHash);
  return false;
}
