import { describe, it, expect } from 'vitest';
import { api, signup, auth, TEST_PASSWORD, ADMIN_CODE, inviteAndAccept } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { sentEmails } from '../src/email.js';
import { REDACTED_QUERY_PARAMS } from '../src/tracing.js';
import { INVITATIONS_PER_ADDRESS_PER_DAY } from '../src/routes/organizations.js';
import { SITE_AMENITIES } from '../src/amenityOptions.js';

// Lot X : sécurité et RGPD (point global du 2026-12-08, constats S1 à S7) — lien de vérification
// d'email réservé au compte connecté ; dernier owner sous verrou ; équipements en liste fermée ;
// invitations plafonnées par adresse ; jetons d'URL masqués dans les traces ; export des
// verrouillages d'adresse ; email de facturation personnel effacé.

function verifyTokenFor(email: string): string {
  const mail = [...sentEmails].reverse().find((m) => m.to === email && m.subject.startsWith('Confirmez'));
  const match = mail?.html.match(/verify-email\?token=([^"&\s]+)/);
  if (!match) throw new Error(`no verification email for ${email}`);
  return decodeURIComponent(match[1]);
}

const verified = async (userId: string) =>
  (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).emailVerifiedAt !== null;

describe('lot X — le lien de vérification ne vaut que pour le compte connecté (S1)', () => {
  it('sans session : 401, l’adresse reste non vérifiée et le jeton reste utilisable', async () => {
    // Quelqu'un s'inscrit avec l'adresse d'une autre personne : c'est elle qui reçoit le lien.
    const squatter = await signup('cyclist');
    const token = verifyTokenFor(squatter.email);
    // La vraie titulaire clique, sans être connectée au compte (elle n'en a pas le mot de passe).
    expect((await api().post('/api/auth/verify-email').send({ token })).status).toBe(401);
    expect(await verified(squatter.userId)).toBe(false);
    // Le compte reste repris par « mot de passe oublié » avec son nettoyage (lots S et W).
    expect((await api().post('/api/auth/verify-email').set(auth(squatter.token)).send({ token })).status).toBe(200);
  });

  it('connecté à un autre compte : 400 comme un jeton inconnu, rien n’est consommé', async () => {
    const target = await signup('cyclist');
    const other = await signup('cyclist');
    const token = verifyTokenFor(target.email);
    const wrong = await api().post('/api/auth/verify-email').set(auth(other.token)).send({ token });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error).toBe('Lien de vérification invalide ou expiré');
    expect(await verified(target.userId)).toBe(false);
    expect(await verified(other.userId)).toBe(false);
    expect((await api().post('/api/auth/verify-email').set(auth(target.token)).send({ token })).status).toBe(200);
    expect(await verified(target.userId)).toBe(true);
  });
});

async function createOrg(token: string, billingEmail = 'compta@test.com') {
  const res = await api()
    .post('/api/organizations')
    .set(auth(token))
    .send({ name: `Org X ${Date.now()}`, type: 'employer', billing_email: billingEmail });
  expect(res.status).toBe(201);
  await prisma.organization.update({ where: { id: res.body.id }, data: { status: 'active' } });
  return res.body.id as string;
}

const ownerCount = (orgId: string) => prisma.organizationMember.count({ where: { orgId, role: 'owner' } });

describe('lot X — une organisation garde un owner actif (S2)', () => {
  it('deux owners qui se retirent l’un l’autre en même temps : un seul retrait passe', async () => {
    const a = await signup('cyclist');
    const b = await signup('cyclist');
    const orgId = await createOrg(a.token);
    expect((await inviteAndAccept(a.token, orgId, b, 'owner')).status).toBe(201);

    const [ab, ba] = await Promise.all([
      api().delete(`/api/organizations/${orgId}/members/${b.userId}`).set(auth(a.token)),
      api().delete(`/api/organizations/${orgId}/members/${a.userId}`).set(auth(b.token)),
    ]);
    // Le perdant est soit refusé par la garde (400), soit déjà retiré (403/404 de requireOrgRole).
    expect([ab.status, ba.status].filter((s) => s === 204)).toHaveLength(1);
    expect(await ownerCount(orgId)).toBe(1);
  });

  it('un owner suspendu ne compte pas : le dernier owner actif ne part pas', async () => {
    const a = await signup('cyclist');
    const b = await signup('cyclist');
    const orgId = await createOrg(a.token);
    expect((await inviteAndAccept(a.token, orgId, b, 'owner')).status).toBe(201);
    await prisma.user.update({ where: { id: b.userId }, data: { isActive: false } });

    const leave = await api().delete(`/api/organizations/${orgId}/members/${a.userId}`).set(auth(a.token));
    expect(leave.status).toBe(400);
    expect(leave.body.error).toContain('owner actif');
    // Rétrograder l'owner suspendu reste possible : un owner actif demeure.
    const demote = await api().patch(`/api/organizations/${orgId}/members/${b.userId}`).set(auth(a.token)).send({ role: 'staff' });
    expect(demote.status).toBe(200);
    expect(await ownerCount(orgId)).toBe(1);
  });
});

const site = (extra: Record<string, unknown> = {}) => ({
  name: `Site X ${Date.now()}`,
  address: '1 rue X',
  city: 'Lyon',
  postal_code: '69001',
  hourly_rate: 2,
  daily_rate: 15,
  capacity: 3,
  ...extra,
});

describe('lot X — équipements en liste fermée (S3)', () => {
  it('à la création : seule la liste proposée est acceptée', async () => {
    const owner = await signup('owner');
    const bad = await api().post('/api/concierges').set(auth(owner.token)).send(site({ amenities: ['Appelez le 06 00 00 00 00'] }));
    expect(bad.status).toBe(400);
    const tooMany = await api()
      .post('/api/concierges')
      .set(auth(owner.token))
      .send(site({ amenities: Array.from({ length: 21 }, (_, i) => `a${i}`) }));
    expect(tooMany.status).toBe(400);
    const tooLong = await api().post('/api/concierges').set(auth(owner.token)).send(site({ amenities: ['x'.repeat(61)] }));
    expect(tooLong.status).toBe(400);

    const ok = await api()
      .post('/api/concierges')
      .set(auth(owner.token))
      .send(site({ amenities: [SITE_AMENITIES[0], SITE_AMENITIES[0], SITE_AMENITIES[1]] }));
    expect(ok.status).toBe(201);
    // Doublons retirés.
    expect(ok.body.amenities).toEqual([SITE_AMENITIES[0], SITE_AMENITIES[1]]);
  });

  it('à la modification : une ancienne valeur reste, une nouvelle valeur libre est refusée ; l’admin modère', async () => {
    const owner = await signup('owner');
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    const created = await api().post('/api/concierges').set(auth(owner.token)).send(site());
    await prisma.conciergeService.update({ where: { id: created.body.id }, data: { amenities: ['Ancienne saisie'] } });

    const keep = await api()
      .patch(`/api/concierges/${created.body.id}`)
      .set(auth(owner.token))
      .send({ amenities: ['Ancienne saisie', 'Douches'] });
    expect(keep.status).toBe(200);
    const add = await api().patch(`/api/concierges/${created.body.id}`).set(auth(owner.token)).send({ amenities: ['Promo -50 %'] });
    expect(add.status).toBe(400);
    const byAdmin = await api().patch(`/api/concierges/${created.body.id}`).set(auth(admin.token)).send({ amenities: ['Parking'] });
    expect(byAdmin.status).toBe(200);
    expect(byAdmin.body.amenities).toEqual(['Parking']);
  });
});

describe('lot X — invitations plafonnées par adresse (S4)', () => {
  it('inviter, retirer, ré-inviter : au-delà du plafond sur 24 h, 429, même depuis une autre organisation', async () => {
    const a = await signup('cyclist');
    const target = `cible_${Date.now()}@test.com`;
    const orgId = await createOrg(a.token);
    const invite = (org: string) =>
      api().post(`/api/organizations/${org}/invitations`).set(auth(a.token)).send({ email: target, role: 'staff' });

    for (let i = 0; i < INVITATIONS_PER_ADDRESS_PER_DAY; i++) {
      const res = await invite(orgId);
      expect(res.status).toBe(201);
      expect((await api().delete(`/api/organizations/${orgId}/invitations/${res.body.id}`).set(auth(a.token))).status).toBe(204);
    }
    const before = sentEmails.filter((m) => m.to === target).length;
    expect((await invite(orgId)).status).toBe(429);
    const other = await createOrg(a.token);
    expect((await invite(other)).status).toBe(429);
    expect(sentEmails.filter((m) => m.to === target).length).toBe(before);
  });
});

describe('lot X — traces, export et effacement (S5 à S7)', () => {
  it('les jetons passés dans l’adresse sont masqués dans les traces', () => {
    for (const p of ['token', 'ticket']) expect(REDACTED_QUERY_PARAMS).toContain(p);
  });

  it('l’export reprend les verrouillages posés sur l’adresse, sans IP', async () => {
    const acc = await signup('cyclist');
    await prisma.auditLog.create({
      data: { action: 'auth.account_locked', targetType: 'auth', ip: '203.0.113.9', metadata: { email: acc.email } },
    });
    const res = await api().get('/api/profiles/me/export').set(auth(acc.token));
    const locks = res.body.audit_log.filter((a: { action: string }) => a.action === 'auth.account_locked');
    expect(locks).toHaveLength(1);
    expect(locks[0].ip).toBeNull();
    expect(JSON.stringify(res.body)).not.toContain('203.0.113.9');
  });

  it('l’effacement retire l’adresse personnelle de l’email de facturation d’une organisation qui continue', async () => {
    const a = await signup('cyclist');
    const b = await signup('cyclist');
    const orgId = await createOrg(a.token, a.email.toUpperCase());
    expect((await inviteAndAccept(a.token, orgId, b, 'owner')).status).toBe(201);
    const other = await createOrg(b.token, 'factures@test.com');

    const erase = await api().delete('/api/profiles/me').set(auth(a.token)).send({ password: TEST_PASSWORD });
    expect(erase.status).toBe(204);
    const org = await prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
    expect(org.billingEmail).toBeNull();
    expect(org.status).toBe('active');
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: other } })).billingEmail).toBe('factures@test.com');
  });
});
