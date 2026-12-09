import { describe, it, expect, beforeAll } from 'vitest';
import { createHmac } from 'node:crypto';
import { api, signup, auth, ADMIN_CODE, pinCommissionRate, type Account } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { ensurePassPlans } from '../src/passPlans.js';
import { base32Encode, generateTotp } from '../src/auth/totp.js';
import { anonymizeUser } from '../src/gdpr.js';
import { pinKeyVersionAt, rotateSitePinKeys } from '../src/access.js';

// Lot K — clé PIN d'un site renouvelée à chaque départ du personnel : l'ancien membre garde une
// clé qui ne vérifie plus rien ; les entrées hors ligne d'avant le départ restent valables.

async function site(owner: Account) {
  const admin = await signup('admin', { adminCode: ADMIN_CODE });
  const c = await api()
    .post('/api/concierges')
    .set(auth(owner.token))
    .send({ name: `PinK-${Date.now()}`, address: '1 rue', city: 'Lyon', postal_code: '69001', hourly_rate: 2, daily_rate: 6, capacity: 50, monthly_rate: 24.9 });
  await api().post(`/api/concierges/${c.body.id}/approve`).set(auth(admin.token));
  return c.body.id as string;
}

/** Organisation qui porte le site : l'hôte en est owner, plus un membre `staff`. */
async function staffedSite() {
  const owner = await signup('owner');
  const siteId = await site(owner);
  const org = await prisma.organization.create({ data: { name: `OpK-${Date.now()}`, type: 'operator', status: 'active' } });
  await prisma.conciergeService.update({ where: { id: siteId }, data: { orgId: org.id } });
  const staff = await signup('cyclist');
  await prisma.organizationMember.createMany({
    data: [
      { orgId: org.id, userId: owner.userId, role: 'owner' },
      { orgId: org.id, userId: staff.userId, role: 'staff' },
    ],
  });
  return { owner, siteId, orgId: org.id, staff };
}

async function holder(siteId: string) {
  const cyclist = await signup('cyclist');
  const sub = await api().post('/api/passes').set(auth(cyclist.token)).send({ plan_code: 'monthly', concierge_id: siteId, immediate_start: true });
  expect(sub.status).toBe(201);
  const passId = sub.body.pass.id as string;
  const credential = async () => {
    const c = await api().get(`/api/access/passes/${passId}/credential`).set(auth(cyclist.token));
    expect(c.status).toBe(200);
    const secret = base32Encode(Buffer.from(c.body.pin_secret, 'base64url'));
    return {
      body: c.body,
      code: (atMs = Date.now()) => generateTotp(secret, atMs),
      qr: (atMs = Date.now()) => `${c.body.token}.${generateTotp(secret, atMs)}`,
    };
  };
  return { cyclist, passId, credential };
}

const check = (token: string, body: Record<string, unknown>) => api().post('/api/access/verify').set(auth(token)).send(body);
const bundle = (token: string, siteId: string) => api().get(`/api/access/sites/${siteId}/offline`).set(auth(token));
/** Code PIN d'un pass calculé, comme le ferait un appareil, à partir d'une clé de site. */
const codeFromSiteKey = (siteKey: string, passId: string, atMs = Date.now()) =>
  generateTotp(base32Encode(createHmac('sha256', Buffer.from(siteKey, 'base64url')).update(passId).digest().subarray(0, 20)), atMs);
const rotations = (siteId: string) =>
  prisma.sitePinKeyRotation.findMany({ where: { conciergeId: siteId }, orderBy: { version: 'asc' } });

describe('Lot K — clé PIN renouvelée au départ du personnel', () => {
  beforeAll(async () => {
    await ensurePassPlans();
    await pinCommissionRate(0.15, 0);
  });

  it('change la clé au retrait d’un membre : son ancienne clé ne vérifie plus rien, le cycliste se met à jour', async () => {
    const { owner, siteId, orgId, staff } = await staffedSite();
    const h = await holder(siteId);
    const before = await h.credential();
    const leaving = await bundle(staff.token, siteId);
    expect(leaving.body.pin_key_version).toBe(0);
    // Avant le départ, la clé du membre retrouve bien le code du pass.
    expect(codeFromSiteKey(leaving.body.site_pin_key, h.passId)).toBe(before.code());

    const removed = await api().delete(`/api/organizations/${orgId}/members/${staff.userId}`).set(auth(owner.token));
    expect(removed.status).toBe(204);
    expect((await rotations(siteId)).map((r) => [r.version, r.reason])).toEqual([[1, 'member_removed']]);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'access.pin_key_rotate', targetId: siteId } });
    expect(audit.metadata).toMatchObject({ reason: 'member_removed', version: 1 });

    // L'ancien membre n'a plus accès au paquet, et sa clé ne produit plus de code accepté.
    expect((await bundle(staff.token, siteId)).status).toBe(403);
    expect((await check(owner.token, { site_id: siteId, pin: codeFromSiteKey(leaving.body.site_pin_key, h.passId) })).status).toBe(404);
    // Les identifiants d'avant ne valent plus (QR compris) : il faut les recharger.
    expect((await check(owner.token, { site_id: siteId, qr: before.qr() })).status).toBe(409);

    const after = await h.credential();
    expect(after.body.pin_secret).not.toBe(before.body.pin_secret);
    expect((await check(owner.token, { site_id: siteId, qr: after.qr() })).status).toBe(200);
    const next = Date.now() + 30_000;

    // Le personnel restant reçoit la nouvelle clé, cohérente avec le nouveau secret du pass.
    const fresh = await bundle(owner.token, siteId);
    expect(fresh.body.pin_key_version).toBe(1);
    expect(fresh.body.site_pin_key).not.toBe(leaving.body.site_pin_key);
    expect(codeFromSiteKey(fresh.body.site_pin_key, h.passId, next)).toBe(after.code(next));
  });

  it('revalide avec l’ancienne clé une entrée acceptée hors ligne avant la rotation', async () => {
    const { owner, siteId } = await staffedSite();
    const h = await holder(siteId);
    await prisma.pass.update({ where: { id: h.passId }, data: { startsAt: new Date(Date.now() - 86_400_000) } });
    const old = await h.credential();
    const at = Date.now() - 2 * 3_600_000;
    await rotateSitePinKeys([siteId], 'member_removed', null);

    const synced = await check(owner.token, { site_id: siteId, qr: old.qr(at), occurred_at: new Date(at).toISOString() });
    expect(synced.status).toBe(200);
    expect(synced.body.offline).toBe(true);
    // Après la rotation, l'ancienne clé est refusée.
    expect((await check(owner.token, { site_id: siteId, pin: old.code() })).status).toBe(404);
  });

  it('change la clé quand un rôle perd l’accès, pas quand il le garde', async () => {
    const { owner, siteId, orgId, staff } = await staffedSite();
    const billing = await signup('cyclist');
    await prisma.organizationMember.create({ data: { orgId, userId: billing.userId, role: 'billing' } });

    const promote = await api().patch(`/api/organizations/${orgId}/members/${staff.userId}`).set(auth(owner.token)).send({ role: 'manager' });
    expect(promote.status).toBe(200);
    expect(await rotations(siteId)).toHaveLength(0);

    // Un membre `billing` n'a jamais reçu la clé : son départ ne change rien.
    expect((await api().delete(`/api/organizations/${orgId}/members/${billing.userId}`).set(auth(owner.token))).status).toBe(204);
    expect(await rotations(siteId)).toHaveLength(0);

    const demote = await api().patch(`/api/organizations/${orgId}/members/${staff.userId}`).set(auth(owner.token)).send({ role: 'billing' });
    expect(demote.status).toBe(200);
    expect((await rotations(siteId)).map((r) => r.reason)).toEqual(['member_role_changed']);
  });

  it('change la clé d’un site détaché de son organisation et au départ volontaire d’un membre', async () => {
    const a = await staffedSite();
    expect((await api().delete(`/api/organizations/${a.orgId}/members/${a.staff.userId}`).set(auth(a.staff.token))).status).toBe(204);
    expect((await rotations(a.siteId)).map((r) => r.reason)).toEqual(['member_removed']);

    const b = await staffedSite();
    expect((await api().delete(`/api/organizations/${b.orgId}/sites/${b.siteId}`).set(auth(b.owner.token))).status).toBe(204);
    expect((await rotations(b.siteId)).map((r) => r.reason)).toEqual(['site_detached']);
    // Le personnel de l'organisation n'a plus le paquet du site.
    expect((await bundle(b.staff.token, b.siteId)).status).toBe(403);
  });

  it('change la clé quand un membre du personnel efface son compte', async () => {
    const { siteId, staff } = await staffedSite();
    await anonymizeUser(staff.userId);
    expect((await rotations(siteId)).map((r) => r.reason)).toEqual(['account_erased']);
  });

  it('numérote sans conflit deux rotations simultanées, et la base refuse une version ou un motif invalides', async () => {
    const { siteId } = await staffedSite();
    await Promise.all([
      rotateSitePinKeys([siteId], 'member_removed', null),
      rotateSitePinKeys([siteId], 'member_role_changed', null),
    ]);
    expect((await rotations(siteId)).map((r) => r.version)).toEqual([1, 2]);
    expect(await pinKeyVersionAt(siteId)).toBe(2);
    expect(await pinKeyVersionAt(siteId, new Date(Date.now() - 3_600_000))).toBe(0);

    await expect(prisma.sitePinKeyRotation.create({ data: { conciergeId: siteId, version: 0, reason: 'member_removed' } })).rejects.toThrow();
    await expect(prisma.sitePinKeyRotation.create({ data: { conciergeId: siteId, version: 9, reason: 'whim' } })).rejects.toThrow();
  });
});
