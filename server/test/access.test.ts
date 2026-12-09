import { describe, it, expect, beforeAll } from 'vitest';
import { createHmac, createPublicKey, verify } from 'node:crypto';
import { api, signup, auth, ADMIN_CODE, pinCommissionRate, type Account } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { ensurePassPlans } from '../src/passPlans.js';
import { base32Encode, generateTotp } from '../src/auth/totp.js';
import { signPassToken } from '../src/access.js';

// C2 — accès aux sites par pass : QR signé Ed25519 + code TOTP, PIN, révocation, hors ligne.

async function site(owner: Account) {
  const admin = await signup('admin', { adminCode: ADMIN_CODE });
  const c = await api()
    .post('/api/concierges')
    .set(auth(owner.token))
    .send({ name: `Acces-${Date.now()}`, address: '1 rue', city: 'Lyon', postal_code: '69001', hourly_rate: 2, daily_rate: 6, capacity: 50, monthly_rate: 24.9 });
  await api().post(`/api/concierges/${c.body.id}/approve`).set(auth(admin.token));
  return c.body.id as string;
}

/** Cycliste avec un pass actif sur le site, et ses identifiants d'accès. */
async function holder(siteId: string) {
  const cyclist = await signup('cyclist');
  const sub = await api().post('/api/passes').set(auth(cyclist.token)).send({ plan_code: 'monthly', concierge_id: siteId, immediate_start: true });
  expect(sub.status).toBe(201);
  const cred = await api().get(`/api/access/passes/${sub.body.pass.id}/credential`).set(auth(cyclist.token));
  expect(cred.status).toBe(200);
  const secret = base32Encode(Buffer.from(cred.body.pin_secret, 'base64url'));
  return {
    cyclist,
    passId: sub.body.pass.id as string,
    cred: cred.body,
    code: (atMs = Date.now()) => generateTotp(secret, atMs),
    qr: (atMs = Date.now()) => `${cred.body.token}.${generateTotp(secret, atMs)}`,
  };
}

const check = (token: string, body: Record<string, unknown>) => api().post('/api/access/verify').set(auth(token)).send(body);

describe('accès par pass (C2)', () => {
  let owner: Account;
  let siteId: string;

  beforeAll(async () => {
    await ensurePassPlans();
    await pinCommissionRate(0.15, 0);
    owner = await signup('owner');
    siteId = await site(owner);
  });

  it('remet au titulaire un QR signé sans secret, et à lui seul', async () => {
    const h = await holder(siteId);
    const [version, payload, sig] = h.cred.token.split('.');
    expect(version).toBe('BC1');
    expect(sig).toBeTruthy();
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
    expect(Object.keys(claims).sort()).toEqual(['exp', 'kid', 'pass', 'site']);
    expect(claims).toMatchObject({ pass: h.passId, site: siteId });
    expect(h.cred.pin_secret).toBeTruthy();

    const other = await signup('cyclist');
    expect((await api().get(`/api/access/passes/${h.passId}/credential`).set(auth(other.token))).status).toBe(404);
    expect((await api().get('/api/access/passes/pas-un-uuid/credential').set(auth(other.token))).status).toBe(404);
  });

  it('ouvre au QR, puis refuse le même QR rejoué', async () => {
    const h = await holder(siteId);
    const qr = h.qr();
    const ok = await check(owner.token, { site_id: siteId, qr });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ granted: true, pass_id: h.passId, method: 'qr', offline: false });
    const replay = await check(owner.token, { site_id: siteId, qr });
    expect(replay.status).toBe(409);
    expect(replay.body.error).toMatch(/rejeu/);
    expect(await prisma.accessEntry.count({ where: { passId: h.passId } })).toBe(1);
  });

  it('refuse un QR falsifié, expiré, ou présenté sur un autre site', async () => {
    const h = await holder(siteId);
    const victim = await holder(siteId);
    const [, payload, sig] = h.cred.token.split('.');
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
    const forged = Buffer.from(JSON.stringify({ ...claims, pass: victim.passId })).toString('base64url');
    expect((await check(owner.token, { site_id: siteId, qr: `BC1.${forged}.${sig}.${victim.code()}` })).status).toBe(400);
    expect((await check(owner.token, { site_id: siteId, qr: 'n-importe-quoi' })).status).toBe(400);

    const expired = signPassToken({ passId: h.passId, siteId, exp: new Date(Date.now() - 1000) });
    const late = await check(owner.token, { site_id: siteId, qr: `${expired}.${h.code()}` });
    expect(late.status).toBe(409);
    expect(late.body.error).toMatch(/expiré/);

    const otherSite = await site(owner); // même hôte : habilité, mais pas le bon site
    const wrong = await check(owner.token, { site_id: otherSite, qr: h.qr() });
    expect(wrong.status).toBe(409);
    expect(wrong.body.error).toMatch(/pas valable sur ce site/);

    // Code TOTP d'il y a 10 minutes : la capture d'écran ne sert plus.
    expect((await check(owner.token, { site_id: siteId, qr: h.qr(Date.now() - 600_000) })).status).toBe(409);
  });

  it('ouvre au PIN tapé, et refuse un PIN inconnu', async () => {
    const lone = await site(owner);
    const h = await holder(lone);
    const ok = await check(owner.token, { site_id: lone, pin: h.code() });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ pass_id: h.passId, method: 'pin' });
    const wrong = String((Number(h.code()) + 1) % 1_000_000).padStart(6, '0');
    expect((await check(owner.token, { site_id: lone, pin: wrong })).status).toBe(404);
    expect((await check(owner.token, { site_id: lone, pin: '12' })).status).toBe(400);
  });

  it('coupe immédiatement un pass révoqué, le signale aux appareils, puis le rétablit', async () => {
    const h = await holder(siteId);
    const revoke = await api().post(`/api/access/passes/${h.passId}/revoke`).set(auth(owner.token)).send({ reason: 'Vélo volé signalé' });
    expect(revoke.status).toBe(200);
    expect(revoke.body.access_revoked_at).toBeTruthy();
    const refused = await check(owner.token, { site_id: siteId, qr: h.qr() });
    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatch(/révoqué/);
    expect((await api().get(`/api/access/passes/${h.passId}/credential`).set(auth(h.cyclist.token))).status).toBe(409);
    const bundle = await api().get(`/api/access/sites/${siteId}/offline`).set(auth(owner.token));
    expect(bundle.body.revoked).toContain(h.passId);
    expect(bundle.body.passes.map((p: { id: string }) => p.id)).not.toContain(h.passId);

    expect((await api().post(`/api/access/passes/${h.passId}/restore`).set(auth(owner.token)).send({ reason: 'Fausse alerte' })).status).toBe(200);
    expect((await check(owner.token, { site_id: siteId, qr: h.qr() })).status).toBe(200);
    const audits = await prisma.auditLog.findMany({ where: { targetId: h.passId, action: { startsWith: 'access.' } } });
    expect(audits.map((a) => a.action).sort()).toEqual(['access.restore', 'access.revoke']);
  });

  it('refuse un pass résilié et le liste parmi les révocations', async () => {
    const h = await holder(siteId);
    await prisma.pass.update({ where: { id: h.passId }, data: { status: 'cancelled' } });
    expect((await check(owner.token, { site_id: siteId, qr: h.qr() })).status).toBe(409);
    const bundle = await api().get(`/api/access/sites/${siteId}/offline`).set(auth(owner.token));
    expect(bundle.body.revoked).toContain(h.passId);
  });

  it('réserve le contrôle au personnel du site, et la révocation à ses gestionnaires', async () => {
    const h = await holder(siteId);
    const stranger = await signup('cyclist');
    expect((await check(stranger.token, { site_id: siteId, qr: h.qr() })).status).toBe(403);
    expect((await api().get(`/api/access/sites/${siteId}/offline`).set(auth(stranger.token))).status).toBe(403);

    const org = await prisma.organization.create({ data: { name: `Op-${Date.now()}`, type: 'operator', status: 'active' } });
    await prisma.conciergeService.update({ where: { id: siteId }, data: { orgId: org.id } });
    const [staff, billing, manager] = [await signup('cyclist'), await signup('cyclist'), await signup('cyclist')];
    await prisma.organizationMember.createMany({
      data: [
        { orgId: org.id, userId: staff.userId, role: 'staff' },
        { orgId: org.id, userId: billing.userId, role: 'billing' },
        { orgId: org.id, userId: manager.userId, role: 'manager' },
      ],
    });
    expect((await check(staff.token, { site_id: siteId, qr: h.qr() })).status).toBe(200);
    expect((await check(billing.token, { site_id: siteId, pin: h.code() })).status).toBe(403);
    const reason = { reason: 'Incident de badge' };
    expect((await api().post(`/api/access/passes/${h.passId}/revoke`).set(auth(staff.token)).send(reason)).status).toBe(403);
    expect((await api().post(`/api/access/passes/${h.passId}/revoke`).set(auth(manager.token)).send(reason)).status).toBe(200);

    await prisma.organization.update({ where: { id: org.id }, data: { status: 'suspended' } });
    expect((await api().get(`/api/access/sites/${siteId}/offline`).set(auth(staff.token))).status).toBe(403);
    await prisma.conciergeService.update({ where: { id: siteId }, data: { orgId: null } });
  });

  it('revalide à la resynchronisation une entrée acceptée hors ligne', async () => {
    const h = await holder(siteId);
    await prisma.pass.update({ where: { id: h.passId }, data: { startsAt: new Date(Date.now() - 86_400_000) } });
    const at = Date.now() - 2 * 3_600_000;
    const body = { site_id: siteId, qr: h.qr(at), occurred_at: new Date(at).toISOString() };
    const synced = await check(owner.token, body);
    expect(synced.status).toBe(200);
    expect(synced.body.offline).toBe(true);

    // Le même QR accepté par un second appareil hors ligne : rejet tracé à la resynchronisation.
    expect((await check(owner.token, body)).status).toBe(409);
    expect(await prisma.auditLog.count({ where: { action: 'access.offline_rejected', targetId: siteId } })).toBeGreaterThan(0);

    const tooOld = Date.now() - 8 * 86_400_000;
    expect((await check(owner.token, { site_id: siteId, qr: h.qr(tooOld), occurred_at: new Date(tooOld).toISOString() })).status).toBe(400);
  });

  it("donne à l'appareil de contrôle de quoi vérifier QR et PIN sans réseau", async () => {
    const h = await holder(siteId);
    const { body } = await api().get(`/api/access/sites/${siteId}/offline`).set(auth(owner.token));
    expect(body.passes.map((p: { id: string }) => p.id)).toContain(h.passId);
    expect(Date.parse(body.refresh_before)).toBeGreaterThan(Date.now());

    // Signature du QR vérifiable avec la seule clé publique du paquet.
    const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: body.public_key }, format: 'jwk' });
    const [v, payload, sig] = h.cred.token.split('.');
    expect(verify(null, Buffer.from(`${v}.${payload}`), key, Buffer.from(sig, 'base64url'))).toBe(true);
    // Secret PIN du pass dérivable de la clé du site (même calcul que le serveur).
    const derived = createHmac('sha256', Buffer.from(body.site_pin_key, 'base64url')).update(h.passId).digest().subarray(0, 20);
    expect(derived.toString('base64url')).toBe(h.cred.pin_secret);
  });

  it("exporte l'historique des passages (RGPD)", async () => {
    const h = await holder(siteId);
    expect((await check(owner.token, { site_id: siteId, qr: h.qr() })).status).toBe(200);
    const exp = await api().get('/api/profiles/me/export').set(auth(h.cyclist.token));
    expect(exp.status).toBe(200);
    expect(exp.body.access_entries).toHaveLength(1);
  });
});
