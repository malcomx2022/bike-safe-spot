import { passwordSchema } from './auth/passwordPolicy.js';

export const DEV_SEED_ADMIN_EMAIL = 'admin@bikeconciergerie.com';
export const DEV_SEED_ADMIN_PASSWORD = 'ChangeMe123!';

export type SeedAdminPlan =
  | { action: 'create'; email: string; password: string }
  | { action: 'skip'; reason: string };

/** Email de l'admin du seed : celui fourni, sinon celui de démo hors production, sinon vide. */
export function seedAdminEmail(nodeEnv: string, raw: string | undefined): string {
  return (raw ?? '').trim() || (nodeEnv === 'production' ? '' : DEV_SEED_ADMIN_EMAIL);
}

/**
 * Lot E — compte admin du seed. Hors production : identifiants de démo par défaut. En production,
 * le seed est rejoué à chaque déploiement : jamais de mot de passe connu de tous. Un admin n'est
 * créé que si SEED_ADMIN_EMAIL **et** SEED_ADMIN_PASSWORD sont fournis, le mot de passe respectant
 * la politique (et différent de celui de démo) ; sans eux, le seed passe — sauf s'il n'existe
 * encore aucun admin, où il échoue pour ne pas livrer une plateforme sans administrateur.
 */
export function planSeedAdmin(input: {
  nodeEnv: string;
  email?: string;
  password?: string;
  emailExists: boolean;
  anyAdmin: boolean;
}): SeedAdminPlan {
  const production = input.nodeEnv === 'production';
  const email = seedAdminEmail(input.nodeEnv, input.email);
  const password = input.password ?? (production ? '' : DEV_SEED_ADMIN_PASSWORD);

  if (production && (!email || !password)) {
    if (input.anyAdmin) return { action: 'skip', reason: 'SEED_ADMIN_* absents : admin existant conservé' };
    throw new Error(
      'No admin account exists yet: set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD for the first seed in production.',
    );
  }
  if (input.emailExists) return { action: 'skip', reason: `${email} existe déjà` };
  if (production) {
    const policy = passwordSchema.safeParse(password);
    if (!policy.success || password === DEV_SEED_ADMIN_PASSWORD || password.length < 12) {
      throw new Error(
        'SEED_ADMIN_PASSWORD is too weak for production: at least 12 characters with lower case, ' +
          'upper case and a digit (and not the demo password).',
      );
    }
  }
  return { action: 'create', email, password };
}
