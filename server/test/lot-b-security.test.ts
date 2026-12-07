import { describe, it, expect, afterEach } from 'vitest';
import { api, auth, signup, TEST_PASSWORD, inviteAndAccept, uploadedRef, markEmailVerified, type Account } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { env } from '../src/env.js';
import { sentEmails } from '../src/email.js';
import { generateTotp } from '../src/auth/totp.js';
import { anonymizeUser } from '../src/gdpr.js';
import { purgeExpiredTokens } from '../src/retention.js';

// Lot B — sécurité : invitations aux organisations, verrouillage étendu aux vérifications
// d'un utilisateur connecté, code de secours à usage unique, /metrics, photos de fiche,
// effacement des sessions à l'anonymisation.

async function activeOrg(owner: Account, name = `Org ${Date.now()}`) {
  const res = await api().post('/api/organizations').set(auth(owner.token)).send({ name, type: 'operator' });
  expect(res.status).toBe(201);
  await prisma.organization.update({ where: { id: res.body.id }, data: { status: 'active' } });
  return res.body.id as string;
}

const invite = (token: string, orgId: string, email: string, role = 'staff') =>
  api().post(`/api/organizations/${orgId}/invitations`).set(auth(token)).send({ email, role });
const verify = (a: Account) => prisma.user.update({ where: { id: a.userId }, data: { emailVerifiedAt: new Date() } });
const mine = (a: Account) => api().get('/api/organizations/invitations/mine').set(auth(a.token));
const accept = (a: Account, id: string) => api().post(`/api/organizations/invitations/${id}/accept`).set(auth(a.token));
const decline = (a: Account, id: string) => api().post(`/api/organizations/invitations/${id}/decline`).set(auth(a.token));

describe('Lot B — invitations aux organisations', () => {
  it('ne révèle rien sur l’adresse invitée et n’ajoute personne sans son accord', async () => {
    const owner = await signup('owner');
    const invitee = await signup('cyclist');
    const orgId = await activeOrg(owner);

    const existing = await invite(owner.token, orgId, invitee.email);
    const unknown = await invite(owner.token, orgId, `personne_${Date.now()}@example.com`);
    expect(existing.status).toBe(201);
    expect(unknown.status).toBe(201);
    // Même forme de réponse, aucun nom ni identifiant de compte.
    expect(Object.keys(existing.body).sort()).toEqual(Object.keys(unknown.body).sort());
    expect(JSON.stringify(existing.body)).not.toContain(invitee.userId);
    expect(existing.body).not.toHaveProperty('full_name');

    // Pas encore membre : ni accès, ni présence dans la liste.
    expect((await api().get(`/api/organizations/${orgId}`).set(auth(invitee.token))).status).toBe(404);
    const members = await api().get(`/api/organizations/${orgId}/members`).set(auth(owner.token));
    expect(members.body.map((m: { user_id: string }) => m.user_id)).not.toContain(invitee.userId);
    const pending = await api().get(`/api/organizations/${orgId}/invitations`).set(auth(owner.token));
    expect(pending.body.map((i: { id: string }) => i.id)).toEqual([existing.body.id, unknown.body.id]);

    // Email envoyé à l'adresse invitée, objet fixe.
    const mail = sentEmails.filter((m) => m.to === invitee.email).at(-1);
    expect(mail?.subject).toBe('Invitation à rejoindre une organisation sur BikeConciergerie');

    // Le journal ne garde pas l'adresse d'un tiers.
    const log = await prisma.auditLog.findFirst({
      where: { action: 'organization.invitation_send', targetId: orgId },
      orderBy: { createdAt: 'desc' },
    });
    expect(JSON.stringify(log?.metadata)).not.toContain('@');
  });

  it('exige que l’invité·e ait vérifié l’adresse invitée ; une autre personne reçoit 404', async () => {
    const owner = await signup('owner');
    const invitee = await signup('cyclist');
    const intruder = await signup('cyclist');
    const orgId = await activeOrg(owner);
    const inv = await invite(owner.token, orgId, invitee.email, 'manager');

    expect((await accept(intruder, inv.body.id)).status).toBe(404);
    expect((await decline(intruder, inv.body.id)).status).toBe(404);
    expect((await mine(intruder)).body.invitations).toEqual([]);

    const listed = await mine(invitee);
    expect(listed.body.email_verified).toBe(false);
    expect(listed.body.invitations).toMatchObject([{ id: inv.body.id, role: 'manager', org_type: 'operator' }]);
    const unverified = await accept(invitee, inv.body.id);
    expect(unverified.status).toBe(403);
    expect(unverified.body.error).toMatch(/Vérifiez/);

    await verify(invitee);
    const ok = await accept(invitee, inv.body.id);
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ id: orgId, role: 'manager' });
    expect((await api().get(`/api/organizations/${orgId}`).set(auth(invitee.token))).status).toBe(200);
    // Usage unique.
    expect((await accept(invitee, inv.body.id)).status).toBe(410);
    const audit = await prisma.auditLog.findFirst({ where: { action: 'organization.member_add', actorId: invitee.userId } });
    expect(audit?.metadata).toMatchObject({ invitation_id: inv.body.id, role: 'manager' });
  });

  it('accepte une seule fois sous des clics simultanés', async () => {
    const owner = await signup('owner');
    const invitee = await signup('cyclist');
    const orgId = await activeOrg(owner);
    const inv = await invite(owner.token, orgId, invitee.email);
    await verify(invitee);
    const results = await Promise.all([accept(invitee, inv.body.id), accept(invitee, inv.body.id)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 410]);
    expect(await prisma.organizationMember.count({ where: { orgId, userId: invitee.userId } })).toBe(1);
  });

  it('refuser, retirer ou laisser expirer ferme l’invitation (410)', async () => {
    const owner = await signup('owner');
    const a = await signup('cyclist');
    const b = await signup('cyclist');
    const c = await signup('cyclist');
    const orgId = await activeOrg(owner);
    for (const x of [a, b, c]) await verify(x);

    const ia = await invite(owner.token, orgId, a.email);
    expect((await decline(a, ia.body.id)).status).toBe(204);
    expect((await accept(a, ia.body.id)).status).toBe(410);

    const ib = await invite(owner.token, orgId, b.email);
    expect((await api().delete(`/api/organizations/${orgId}/invitations/${ib.body.id}`).set(auth(owner.token))).status).toBe(204);
    expect((await accept(b, ib.body.id)).status).toBe(410);
    expect((await api().delete(`/api/organizations/${orgId}/invitations/${ib.body.id}`).set(auth(owner.token))).status).toBe(404);

    const ic = await invite(owner.token, orgId, c.email);
    await prisma.organizationInvitation.update({ where: { id: ic.body.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await accept(c, ic.body.id)).status).toBe(410);
    expect((await mine(c)).body.invitations).toEqual([]);
    // Une invitation expirée ne bloque pas la suivante.
    expect((await invite(owner.token, orgId, c.email)).status).toBe(201);
  });

  it('applique les rôles : staff n’invite pas, un manager n’invite ni ne retire un owner', async () => {
    const owner = await signup('owner');
    const manager = await signup('cyclist');
    const staff = await signup('cyclist');
    const orgId = await activeOrg(owner);
    expect((await inviteAndAccept(owner.token, orgId, manager, 'manager')).status).toBe(201);
    expect((await inviteAndAccept(owner.token, orgId, staff, 'staff')).status).toBe(201);

    expect((await invite(staff.token, orgId, 'x@example.com')).status).toBe(403);
    expect((await api().get(`/api/organizations/${orgId}/invitations`).set(auth(staff.token))).status).toBe(403);
    expect((await invite(manager.token, orgId, 'y@example.com', 'owner')).status).toBe(403);
    const ownerInvite = await invite(owner.token, orgId, 'z@example.com', 'owner');
    expect(ownerInvite.status).toBe(201);
    expect(
      (await api().delete(`/api/organizations/${orgId}/invitations/${ownerInvite.body.id}`).set(auth(manager.token))).status,
    ).toBe(403);
    // Doublon en attente, membre existant.
    expect((await invite(owner.token, orgId, 'z@example.com', 'staff')).status).toBe(409);
    expect((await invite(owner.token, orgId, staff.email)).status).toBe(409);
    // Un non-membre ne voit pas l'organisation.
    const stranger = await signup('owner');
    expect((await invite(stranger.token, orgId, stranger.email)).status).toBe(404);
  });

  it('une organisation non validée n’envoie pas d’invitation (pas de relais d’emails)', async () => {
    const owner = await signup('owner');
    const res = await api().post('/api/organizations').set(auth(owner.token)).send({ name: 'Org en attente', type: 'employer' });
    const before = sentEmails.length;
    const inv = await invite(owner.token, res.body.id, 'cible@example.com');
    expect(inv.status).toBe(403);
    expect(sentEmails.length).toBe(before);
  });

  it('échappe le nom de l’organisation dans l’email', async () => {
    const owner = await signup('owner');
    const orgId = await activeOrg(owner, '<a href="https://evil.example">Clique</a>');
    await invite(owner.token, orgId, 'echappe@example.com');
    const mail = sentEmails.filter((m) => m.to === 'echappe@example.com').at(-1)!;
    expect(mail.html).not.toContain('<a href="https://evil.example">');
    expect(mail.html).toContain('&lt;a href=');
  });

  it('RGPD : invitations exportées, effacées avec le compte, purgées après expiration', async () => {
    const owner = await signup('owner');
    const invitee = await signup('cyclist');
    const orgId = await activeOrg(owner);
    const inv = await invite(owner.token, orgId, invitee.email);

    const exported = await api().get('/api/profiles/me/export').set(auth(invitee.token));
    expect(exported.body.organization_invitations).toHaveLength(1);
    expect(JSON.stringify(exported.body.organization_invitations)).not.toContain(owner.email);

    await anonymizeUser(invitee.userId);
    expect(await prisma.organizationInvitation.findUnique({ where: { id: inv.body.id } })).toBeNull();

    const old = await invite(owner.token, orgId, `ancien_${Date.now()}@example.com`);
    await prisma.organizationInvitation.update({
      where: { id: old.body.id },
      data: { expiresAt: new Date(Date.now() - 31 * 24 * 3600 * 1000) },
    });
    const purged = await purgeExpiredTokens();
    expect(purged.organization_invitations).toBeGreaterThanOrEqual(1);
    expect(await prisma.organizationInvitation.findUnique({ where: { id: old.body.id } })).toBeNull();
  });

  it('l’ancien ajout direct par email n’existe plus', async () => {
    const owner = await signup('owner');
    const target = await signup('cyclist');
    const orgId = await activeOrg(owner);
    const res = await api().post(`/api/organizations/${orgId}/members`).set(auth(owner.token)).send({ email: target.email, role: 'staff' });
    expect(res.status).toBe(404);
    expect(await prisma.organizationMember.count({ where: { orgId, userId: target.userId } })).toBe(0);
  });
});

describe('Lot B — verrouillage des vérifications d’un utilisateur connecté', () => {
  const attempts = () => env.authMaxFailedAttempts;
  const login = (email: string, password = TEST_PASSWORD) => api().post('/api/auth/login').send({ email, password });

  it('changer de mot de passe : les erreurs comptent, puis 423 partout', async () => {
    const acc = await signup('cyclist');
    const change = (currentPassword: string) =>
      api().post('/api/auth/change-password').set(auth(acc.token)).send({ currentPassword, newPassword: 'Nouveau123' });
    for (let i = 1; i < attempts(); i++) expect((await change('Mauvais123')).status).toBe(400);
    expect((await change('Mauvais123')).status).toBe(423);
    // Verrouillé : même le bon mot de passe est refusé, à la connexion aussi.
    expect((await change(TEST_PASSWORD)).status).toBe(423);
    expect((await login(acc.email)).status).toBe(423);
    const audit = await prisma.auditLog.findFirst({ where: { action: 'auth.account_locked', targetId: acc.userId } });
    expect(audit?.metadata).toMatchObject({ reason: 'reauth_password_change' });
  });

  it('supprimer son compte : un mauvais mot de passe compte dans le verrouillage', async () => {
    const acc = await signup('cyclist');
    const del = (password: string) => api().delete('/api/profiles/me').set(auth(acc.token)).send({ password });
    for (let i = 1; i < attempts(); i++) expect((await del('Mauvais123')).status).toBe(401);
    expect((await del('Mauvais123')).status).toBe(423);
    expect((await del(TEST_PASSWORD)).status).toBe(423);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: acc.userId } })).deletedAt).toBeNull();
  });

  it('2FA : mot de passe et code faux comptent, même après un bon mot de passe', async () => {
    const acc = await signup('cyclist');
    await markEmailVerified(acc.email);
    const setup = await api().post('/api/auth/mfa/setup').set(auth(acc.token));
    const secret = setup.body.secret as string;
    const enable = (password: string) =>
      api().post('/api/auth/mfa/enable').set(auth(acc.token)).send({ code: generateTotp(secret), password });
    expect((await enable('Mauvais123')).status).toBe(400);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: acc.userId } })).failedLoginAttempts).toBe(1);
    expect((await enable(TEST_PASSWORD)).status).toBe(200);
    // Seule une connexion complète remet le compteur à zéro.
    expect((await api().post('/api/auth/login').send({ email: acc.email, password: TEST_PASSWORD, code: generateTotp(secret, Date.now() + 30_000) })).status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: acc.userId } })).failedLoginAttempts).toBe(0);

    const disable = (code: string) =>
      api().post('/api/auth/mfa/disable').set(auth(acc.token)).send({ code, password: TEST_PASSWORD });
    for (let i = 1; i < attempts(); i++) expect((await disable('000000')).status).toBe(400);
    expect((await disable('000000')).status).toBe(423);
    expect((await api().get('/api/auth/me').set(auth(acc.token))).body.user.mfa_enabled).toBe(true);
  });

  it('un code de secours ne sert qu’une fois, même sous des connexions simultanées', async () => {
    const acc = await signup('cyclist');
    await markEmailVerified(acc.email);
    const setup = await api().post('/api/auth/mfa/setup').set(auth(acc.token));
    const enabled = await api()
      .post('/api/auth/mfa/enable')
      .set(auth(acc.token))
      .send({ code: generateTotp(setup.body.secret), password: TEST_PASSWORD });
    const code = (enabled.body.recovery_codes as string[])[0];
    const results = await Promise.all(
      [0, 1, 2].map(() => api().post('/api/auth/login').send({ email: acc.email, password: TEST_PASSWORD, code })),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
  });
});

describe('Lot B — /metrics', () => {
  const saved = { nodeEnv: env.nodeEnv, metricsToken: env.metricsToken };
  afterEach(() => {
    env.nodeEnv = saved.nodeEnv;
    env.metricsToken = saved.metricsToken;
  });

  it('est fermé (404) en production sans METRICS_TOKEN', async () => {
    env.nodeEnv = 'production';
    env.metricsToken = '';
    expect((await api().get('/metrics')).status).toBe(404);
  });

  it('exige le jeton quand il est défini', async () => {
    env.metricsToken = 'jeton-metrics-test';
    expect((await api().get('/metrics')).status).toBe(401);
    expect((await api().get('/metrics').set('Authorization', 'Bearer mauvais')).status).toBe(401);
    const ok = await api().get('/metrics').set('Authorization', 'Bearer jeton-metrics-test');
    expect(ok.status).toBe(200);
    expect(ok.text).toContain('http_requests_total');
  });
});

describe('Lot B — photos de fiche limitées au stockage de l’application', () => {
  const site = {
    name: 'Atelier photo', description: 'Abri', address: '1 rue des Tests', city: 'Lyon', postal_code: '69001',
    hourly_rate: 2, daily_rate: 10, capacity: 3,
  };

  it('refuse une URL externe à la création comme à la modification', async () => {
    const owner = await signup('owner');
    const own = await uploadedRef(owner.userId);
    const external = await api()
      .post('/api/concierges')
      .set(auth(owner.token))
      .send({ ...site, images: ['https://tracker.example/pixel.jpg'] });
    expect(external.status).toBe(400);
    const traversal = await api().post('/api/concierges').set(auth(owner.token)).send({ ...site, images: ['/uploads/../.env'] });
    expect(traversal.status).toBe(400);

    const created = await api().post('/api/concierges').set(auth(owner.token)).send({ ...site, images: [own] });
    expect(created.status).toBe(201);
    const patch = (images: string[]) =>
      api().patch(`/api/concierges/${created.body.id}`).set(auth(owner.token)).send({ images });
    expect((await patch([own, 'http://ailleurs.example/x.png'])).status).toBe(400);
    expect((await patch(Array(9).fill(own))).status).toBe(400);
    expect((await patch([])).status).toBe(200);
  });

  it('garde une photo ancienne déjà sur la fiche (pas de fiche bloquée)', async () => {
    const owner = await signup('owner');
    const own = await uploadedRef(owner.userId);
    const created = await api().post('/api/concierges').set(auth(owner.token)).send({ ...site, images: [own] });
    const legacy = 'https://images.example/ancienne.jpg';
    await prisma.conciergeService.update({ where: { id: created.body.id }, data: { images: [legacy] } });
    const res = await api()
      .patch(`/api/concierges/${created.body.id}`)
      .set(auth(owner.token))
      .send({ images: [legacy, own], name: 'Atelier photo renommé' });
    expect(res.status).toBe(200);
  });
});

describe('Lot B — RGPD : sessions effacées avec le compte', () => {
  it('supprime les refresh tokens (et l’IP de leur création) à l’anonymisation', async () => {
    const acc = await signup('cyclist');
    await api().post('/api/auth/login').send({ email: acc.email, password: TEST_PASSWORD });
    expect(await prisma.refreshToken.count({ where: { userId: acc.userId } })).toBeGreaterThan(0);
    await anonymizeUser(acc.userId);
    expect(await prisma.refreshToken.count({ where: { userId: acc.userId } })).toBe(0);
  });
});

