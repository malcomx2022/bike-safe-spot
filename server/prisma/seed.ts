import { prisma } from '../src/prisma.js';
import { hashPassword } from '../src/auth/password.js';
import { env } from '../src/env.js';
import { ensurePassPlans } from '../src/passPlans.js';

/** Id fixe : l'organisation de démonstration se met à jour au lieu de se dupliquer. */
const DEMO_ORG_ID = '00000000-0000-4000-8000-00000000b2b1';

/**
 * Seeds baseline data: the active commission setting and a default admin account.
 * Credentials are read from env so no secrets are committed.
 */
async function main() {
  // Active commission rate (mirrors the old default-insert migration).
  const existingSettings = await prisma.commissionSetting.findFirst({ where: { isActive: true } });
  if (!existingSettings) {
    await prisma.commissionSetting.create({
      data: {
        commissionRate: env.defaultCommissionRate,
        description: 'Taux de commission par défaut de la plateforme',
        isActive: true,
      },
    });
    console.log('✔ Commission setting created');
  }

  // Default admin account.
  const adminEmail = process.env.SEED_ADMIN_EMAIL ?? 'admin@bikeconciergerie.com';
  const adminPassword = process.env.SEED_ADMIN_PASSWORD ?? 'ChangeMe123!';
  const existingAdmin = await prisma.user.findUnique({ where: { email: adminEmail } });
  if (!existingAdmin) {
    await prisma.user.create({
      data: {
        email: adminEmail,
        passwordHash: await hashPassword(adminPassword),
        profile: { create: { email: adminEmail, fullName: 'Administrateur' } },
        roles: { create: { role: 'admin' } },
      },
    });
    console.log(`✔ Admin account created (${adminEmail})`);
  }

  // Formules de pass de référence (B1), dans tous les environnements.
  const plans = await ensurePassPlans();
  if (plans > 0) console.log(`✔ ${plans} pass plan(s) created`);

  // Organisation de démonstration (B1) : jamais en production.
  if (env.nodeEnv !== 'production') {
    await prisma.organization.upsert({
      where: { id: DEMO_ORG_ID },
      update: {},
      create: { id: DEMO_ORG_ID, name: 'Opérateur démo', type: 'operator', status: 'active' },
    });
    console.log('✔ Demo organization ready');
  }
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
