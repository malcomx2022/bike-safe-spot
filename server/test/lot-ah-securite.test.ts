import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';

// Lot AH : sécurité et RGPD (point global du 2026-12-09, suite). S1 : des essais de connexion
// simultanés ne dépassent pas le seuil de verrouillage ; S2 : le client Stripe d'un compte effacé
// est supprimé ; S3 : les tests des services externes sont limités ; S4 : le code d'inscription
// admin est comparé à temps constant. SDK Stripe simulé.
const { stripeState, stub } = vi.hoisted(() => ({
  stripeState: { enabled: false },
  stub: { customers: { del: vi.fn() } },
}));
vi.mock('../src/stripe.js', () => ({ getStripe: () => (stripeState.enabled ? stub : null) }));

import { api, auth, signup, ADMIN_CODE, TEST_PASSWORD, type Account } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { env } from '../src/env.js';
import { INTEGRATION_TEST_MAX } from '../src/routes/admin.js';

const MAX = env.authMaxFailedAttempts;
const BURST = MAX * 4;

async function counters(userId: string) {
  return prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { failedLoginAttempts: true, lockedUntil: true },
  });
}

const login = (email: string, password: string) => api().post('/api/auth/login').send({ email, password });

afterAll(() => {
  stripeState.enabled = false;
});
beforeEach(() => {
  stripeState.enabled = false;
  stub.customers.del.mockReset();
  stub.customers.del.mockResolvedValue({ deleted: true });
});

describe('Lot AH — S1 : verrouillage sous essais simultanés', () => {
  it('une rafale de mauvais mots de passe ne fait vérifier que le seuil', async () => {
    const cyclist = await signup('cyclist');
    const results = await Promise.all(Array.from({ length: BURST }, () => login(cyclist.email, 'Mauvais123')));
    const statuses = results.map((r) => r.status);
    // Au plus le seuil d'essais est vérifié (401) ; tous les autres sont refusés sans vérification.
    expect(statuses.filter((s) => s === 401).length).toBeLessThanOrEqual(MAX);
    expect(statuses.filter((s) => s === 423).length).toBeGreaterThanOrEqual(BURST - MAX);
    expect(statuses.every((s) => s === 401 || s === 423)).toBe(true);
    // Le compte est verrouillé : le bon mot de passe est refusé aussi.
    expect((await counters(cyclist.userId)).lockedUntil!.getTime()).toBeGreaterThan(Date.now());
    expect((await login(cyclist.email, TEST_PASSWORD)).status).toBe(423);
  });

  it('un compteur resté au seuil sans verrou devient un verrou qui expire, jamais un blocage sans fin', async () => {
    const cyclist = await signup('cyclist');
    await prisma.user.update({ where: { id: cyclist.userId }, data: { failedLoginAttempts: MAX, lockedUntil: null } });
    expect((await login(cyclist.email, TEST_PASSWORD)).status).toBe(423);
    const locked = await counters(cyclist.userId);
    expect(locked.failedLoginAttempts).toBe(0);
    expect(locked.lockedUntil!.getTime()).toBeGreaterThan(Date.now());
    // Verrou expiré : la connexion repasse et remet tout à zéro.
    await prisma.user.update({ where: { id: cyclist.userId }, data: { lockedUntil: new Date(Date.now() - 1000) } });
    expect((await login(cyclist.email, TEST_PASSWORD)).status).toBe(200);
    expect(await counters(cyclist.userId)).toEqual({ failedLoginAttempts: 0, lockedUntil: null });
  });

  it('un mauvais mot de passe compte, une connexion réussie remet à zéro', async () => {
    const cyclist = await signup('cyclist');
    expect((await login(cyclist.email, 'Mauvais123')).status).toBe(401);
    expect((await counters(cyclist.userId)).failedLoginAttempts).toBe(1);
    expect((await login(cyclist.email, TEST_PASSWORD)).status).toBe(200);
    expect((await counters(cyclist.userId)).failedLoginAttempts).toBe(0);
  });

  it('une vérification demandée à un compte connecté : rafale limitée au seuil, succès sans trace', async () => {
    const cyclist = await signup('cyclist');
    const change = (currentPassword: string) =>
      api()
        .post('/api/auth/change-password')
        .set(auth(cyclist.token))
        .send({ currentPassword, newPassword: TEST_PASSWORD });

    // Bon mot de passe actuel (nouveau identique ⇒ 400 après la vérification) : la réservation
    // de la tentative est rendue, le compteur ne bouge pas.
    await prisma.user.update({ where: { id: cyclist.userId }, data: { failedLoginAttempts: 2 } });
    expect((await change(TEST_PASSWORD)).status).toBe(400);
    expect((await counters(cyclist.userId)).failedLoginAttempts).toBe(2);
    await prisma.user.update({ where: { id: cyclist.userId }, data: { failedLoginAttempts: 0 } });

    const statuses = (await Promise.all(Array.from({ length: BURST }, () => change('Mauvais123')))).map((r) => r.status);
    expect(statuses.filter((s) => s === 400).length).toBeLessThanOrEqual(MAX);
    expect(statuses.filter((s) => s === 423).length).toBeGreaterThanOrEqual(BURST - MAX);
  });
});

describe('Lot AH — S2 : client Stripe supprimé à l’effacement', () => {
  async function customerHolder(): Promise<Account> {
    const cyclist = await signup('cyclist');
    await prisma.profile.update({ where: { id: cyclist.userId }, data: { stripeCustomerId: `cus_${cyclist.userId.slice(0, 8)}` } });
    return cyclist;
  }
  const erase = (a: Account) => api().delete('/api/profiles/me').set(auth(a.token)).send({ password: TEST_PASSWORD });
  const failures = (userId: string) =>
    prisma.auditLog.count({ where: { action: 'gdpr.stripe_customer_erase_failed', targetId: userId } });

  it('supprime le client Stripe (nom, email) avec le compte', async () => {
    stripeState.enabled = true;
    const cyclist = await customerHolder();
    expect((await erase(cyclist)).status).toBe(204);
    expect(stub.customers.del).toHaveBeenCalledWith(`cus_${cyclist.userId.slice(0, 8)}`);
    expect((await prisma.profile.findUniqueOrThrow({ where: { id: cyclist.userId } })).stripeCustomerId).toBeNull();
    expect(await failures(cyclist.userId)).toBe(0);
  });

  it('un client déjà supprimé chez Stripe n’est pas une panne', async () => {
    stripeState.enabled = true;
    stub.customers.del.mockRejectedValue(Object.assign(new Error('No such customer'), { code: 'resource_missing' }));
    const cyclist = await customerHolder();
    expect((await erase(cyclist)).status).toBe(204);
    expect(await failures(cyclist.userId)).toBe(0);
  });

  it('une panne de Stripe n’annule pas l’effacement : elle est tracée (id du client seul)', async () => {
    stripeState.enabled = true;
    stub.customers.del.mockRejectedValue(Object.assign(new Error('timeout'), { type: 'StripeConnectionError' }));
    const cyclist = await customerHolder();
    expect((await erase(cyclist)).status).toBe(204);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: cyclist.userId } });
    expect(user.deletedAt).not.toBeNull();
    const row = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'gdpr.stripe_customer_erase_failed', targetId: cyclist.userId },
    });
    expect(row.metadata).toEqual({ customer_id: `cus_${cyclist.userId.slice(0, 8)}` });
  });

  it('sans client Stripe, aucun appel', async () => {
    stripeState.enabled = true;
    const cyclist = await signup('cyclist');
    expect((await erase(cyclist)).status).toBe(204);
    expect(stub.customers.del).not.toHaveBeenCalled();
  });
});

describe('Lot AH — S3 : tests des services externes limités', () => {
  let admin: Account;
  beforeAll(async () => {
    admin = await signup('admin', { adminCode: ADMIN_CODE });
  });

  it('au-delà du plafond sur la fenêtre, un même service répond 429 ; un autre reste testable', async () => {
    const test = (id: string) => api().post(`/api/admin/integrations/${id}/test`).set(auth(admin.token));
    for (let i = 0; i < INTEGRATION_TEST_MAX; i += 1) expect((await test('database')).status).toBe(200);
    const refused = await test('database');
    expect(refused.status).toBe(429);
    expect(refused.body.error).toMatch(/Trop de tests/);
    expect((await test('storage')).status).toBe(200);
    // Le refus ne s'inscrit pas au journal comme un test.
    expect(
      await prisma.auditLog.count({ where: { actorId: admin.userId, action: 'integration.test', targetId: 'database' } }),
    ).toBe(INTEGRATION_TEST_MAX);
  });
});

describe('Lot AH — S4 : code d’inscription admin', () => {
  it('refuse un code faux, plus court, plus long ou absent ; accepte le bon', async () => {
    for (const adminCode of ['x', `${ADMIN_CODE}x`, ADMIN_CODE.slice(0, -1), undefined]) {
      const res = await api()
        .post('/api/auth/signup')
        .send({ email: `adm_${randomUUID()}@test.com`, password: TEST_PASSWORD, fullName: 'Admin Test', role: 'admin', acceptTerms: true, adminCode });
      expect(res.status).toBe(403);
    }
    const ok = await signup('admin', { adminCode: ADMIN_CODE });
    expect(ok.token).toBeTruthy();
  });
});
