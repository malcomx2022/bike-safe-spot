import { describe, it, expect } from 'vitest';
import { api, signup, auth, ADMIN_CODE, TEST_PASSWORD, createApprovedConcierge, inviteAndAccept, type Account } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { sentEmails } from '../src/email.js';
import { pinKeyVersionAt } from '../src/access.js';

// Lot AD : sécurité et RGPD (point global du 2026-12-09, constats S1 à S5) — invitation qui ne
// survit pas aux droits de son auteur ; clé PIN changée à la suspension ; décisions prises sur la
// personne dans son export ; liens de réinitialisation périmés et pris une fois ; avis d'une
// fiche fermée.

async function activeOrg(owner: Account) {
  const res = await api()
    .post('/api/organizations')
    .set(auth(owner.token))
    .send({ name: `Org AD ${Date.now()}`, type: 'operator', billing_email: 'compta@test.com' });
  expect(res.status).toBe(201);
  await prisma.organization.update({ where: { id: res.body.id }, data: { status: 'active' } });
  return res.body.id as string;
}

async function invite(token: string, orgId: string, email: string, role: string) {
  const res = await api().post(`/api/organizations/${orgId}/invitations`).set(auth(token)).send({ email, role });
  expect(res.status).toBe(201);
  return res.body.id as string;
}

async function verifiedAccount() {
  const a = await signup('cyclist');
  await prisma.user.update({ where: { id: a.userId }, data: { emailVerifiedAt: new Date() } });
  return a;
}

const accept = (token: string, id: string) => api().post(`/api/organizations/invitations/${id}/accept`).set(auth(token));
const mine = async (token: string) =>
  ((await api().get('/api/organizations/invitations/mine').set(auth(token))).body.invitations as { id: string }[]).map((i) => i.id);

describe('lot AD — une invitation ne survit pas aux droits de son auteur (S1)', () => {
  it('manager retiré : son invitation à une seconde adresse est retirée, l’accepter répond 410', async () => {
    const owner = await signup('owner');
    const orgId = await activeOrg(owner);
    const manager = await signup('cyclist');
    expect((await inviteAndAccept(owner.token, orgId, manager, 'manager')).status).toBe(201);
    const second = await verifiedAccount();
    const id = await invite(manager.token, orgId, second.email, 'staff');

    expect((await api().delete(`/api/organizations/${orgId}/members/${manager.userId}`).set(auth(owner.token))).status).toBe(204);
    expect((await prisma.organizationInvitation.findUniqueOrThrow({ where: { id } })).revokedAt).not.toBeNull();
    expect(await mine(second.token)).not.toContain(id);
    expect((await accept(second.token, id)).status).toBe(410);
    expect(await prisma.organizationMember.count({ where: { orgId, userId: second.userId } })).toBe(0);
  });

  it('auteur suspendu : l’invitation n’est plus proposée et l’accepter répond 410 (puis elle est retirée)', async () => {
    const owner = await signup('owner');
    const orgId = await activeOrg(owner);
    const manager = await signup('cyclist');
    expect((await inviteAndAccept(owner.token, orgId, manager, 'manager')).status).toBe(201);
    const invitee = await verifiedAccount();
    const id = await invite(manager.token, orgId, invitee.email, 'staff');
    await prisma.user.update({ where: { id: manager.userId }, data: { isActive: false } });

    expect(await mine(invitee.token)).not.toContain(id);
    expect((await accept(invitee.token, id)).status).toBe(410);
    expect((await prisma.organizationInvitation.findUniqueOrThrow({ where: { id } })).revokedAt).not.toBeNull();
    expect(await prisma.organizationMember.count({ where: { orgId, userId: invitee.userId } })).toBe(0);
  });

  it('owner rétrogradé manager : ses invitations d’owner sont retirées, les autres restent valables', async () => {
    const a = await signup('owner');
    const orgId = await activeOrg(a);
    const b = await signup('cyclist');
    expect((await inviteAndAccept(a.token, orgId, b, 'owner')).status).toBe(201);
    const futureOwner = await verifiedAccount();
    const futureStaff = await verifiedAccount();
    const ownerInvite = await invite(b.token, orgId, futureOwner.email, 'owner');
    const staffInvite = await invite(b.token, orgId, futureStaff.email, 'staff');

    const patch = await api().patch(`/api/organizations/${orgId}/members/${b.userId}`).set(auth(a.token)).send({ role: 'manager' });
    expect(patch.status).toBe(200);
    expect((await accept(futureOwner.token, ownerInvite)).status).toBe(410);
    expect((await accept(futureStaff.token, staffInvite)).status).toBe(201);
  });

  it('auteur toujours habilité : l’invitation s’accepte normalement', async () => {
    const owner = await signup('owner');
    const orgId = await activeOrg(owner);
    const invitee = await verifiedAccount();
    const id = await invite(owner.token, orgId, invitee.email, 'staff');
    expect(await mine(invitee.token)).toContain(id);
    expect((await accept(invitee.token, id)).status).toBe(201);
  });
});

describe('lot AD — la suspension change la clé PIN des sites (S2)', () => {
  async function staffedSite() {
    const { owner, concierge } = await createApprovedConcierge(5);
    const org = await prisma.organization.create({ data: { name: `OpAD-${Date.now()}`, type: 'operator', status: 'active' } });
    await prisma.conciergeService.update({ where: { id: concierge.id }, data: { orgId: org.id } });
    const staff = await signup('cyclist');
    const billing = await signup('cyclist');
    await prisma.organizationMember.createMany({
      data: [
        { orgId: org.id, userId: owner.userId, role: 'owner' },
        { orgId: org.id, userId: staff.userId, role: 'staff' },
        { orgId: org.id, userId: billing.userId, role: 'billing' },
      ],
    });
    return { owner, siteId: concierge.id as string, orgId: org.id, staff, billing };
  }
  const status = (adminToken: string, userId: string, isActive: boolean) =>
    api().patch(`/api/admin/users/${userId}/status`).set(auth(adminToken)).send({ is_active: isActive, reason: 'Contrôle' });

  it('compte du personnel suspendu : nouvelle version ; réactivation ou double suspension : aucune', async () => {
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    const { siteId, staff } = await staffedSite();
    const before = await pinKeyVersionAt(siteId);

    expect((await status(admin.token, staff.userId, false)).status).toBe(200);
    expect(await pinKeyVersionAt(siteId)).toBe(before + 1);
    const rotation = await prisma.sitePinKeyRotation.findFirstOrThrow({ where: { conciergeId: siteId }, orderBy: { version: 'desc' } });
    expect(rotation.reason).toBe('account_suspended');

    expect((await status(admin.token, staff.userId, false)).status).toBe(200);
    expect((await status(admin.token, staff.userId, true)).status).toBe(200);
    expect(await pinKeyVersionAt(siteId)).toBe(before + 1);
  });

  it('hôte suspendu : la clé de son site change ; membre billing suspendu : aucune rotation', async () => {
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    const { siteId, owner, billing } = await staffedSite();
    const before = await pinKeyVersionAt(siteId);
    expect((await status(admin.token, billing.userId, false)).status).toBe(200);
    expect(await pinKeyVersionAt(siteId)).toBe(before);
    expect((await status(admin.token, owner.userId, false)).status).toBe(200);
    expect(await pinKeyVersionAt(siteId)).toBe(before + 1);
  });

  it('organisation suspendue : les sites changent de clé et le paquet hors ligne est refusé (403)', async () => {
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    const { siteId, orgId, staff } = await staffedSite();
    expect((await api().get(`/api/access/sites/${siteId}/offline`).set(auth(staff.token))).status).toBe(200);
    const before = await pinKeyVersionAt(siteId);

    const res = await api().patch(`/api/organizations/${orgId}/status`).set(auth(admin.token)).send({ status: 'suspended' });
    expect(res.status).toBe(200);
    expect(await pinKeyVersionAt(siteId)).toBe(before + 1);
    expect((await api().get(`/api/access/sites/${siteId}/offline`).set(auth(staff.token))).status).toBe(403);
    // Une nouvelle suspension (déjà suspendue) ne rote pas une seconde fois.
    await api().patch(`/api/organizations/${orgId}/status`).set(auth(admin.token)).send({ status: 'suspended' });
    expect(await pinKeyVersionAt(siteId)).toBe(before + 1);
  });
});

describe('lot AD — l’export rend les décisions prises sur la personne (S3)', () => {
  it('suspension, réactivation et changement de rôle, avec motif, sans l’auteur', async () => {
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    const person = await signup('cyclist');
    await api().patch(`/api/admin/users/${person.userId}/status`).set(auth(admin.token)).send({ is_active: false, reason: 'Retards répétés' });
    await api().patch(`/api/admin/users/${person.userId}/status`).set(auth(admin.token)).send({ is_active: true });
    await api().patch(`/api/admin/users/${person.userId}/role`).set(auth(admin.token)).send({ role: 'owner' });

    // La suspension a fermé les sessions : nouvelle connexion pour l'export.
    const login = await api().post('/api/auth/login').send({ email: person.email, password: TEST_PASSWORD });
    expect(login.status).toBe(200);
    const res = await api().get('/api/profiles/me/export').set(auth(login.body.accessToken));
    expect(res.status).toBe(200);
    const decisions = res.body.decisions_about_me as { action: string; details: Record<string, string>; actor_id?: string }[];
    const actions = decisions.map((d) => d.action);
    expect(actions).toEqual(expect.arrayContaining(['user.suspend', 'user.reactivate', 'user.role_change']));
    expect(decisions.find((d) => d.action === 'user.suspend')!.details).toEqual({ reason: 'Retards répétés' });
    expect(decisions.find((d) => d.action === 'user.role_change')!.details).toEqual({ from: 'cyclist', to: 'owner' });
    expect(JSON.stringify(decisions)).not.toContain(admin.userId);
  });

  it('retrait d’une organisation par un owner : rendu au membre retiré', async () => {
    const owner = await signup('owner');
    const orgId = await activeOrg(owner);
    const member = await signup('cyclist');
    expect((await inviteAndAccept(owner.token, orgId, member, 'staff')).status).toBe(201);
    expect((await api().delete(`/api/organizations/${orgId}/members/${member.userId}`).set(auth(owner.token))).status).toBe(204);
    const res = await api().get('/api/profiles/me/export').set(auth(member.token));
    expect(res.status).toBe(200);
    const removal = (res.body.decisions_about_me as { action: string; details: Record<string, string> }[]).find(
      (d) => d.action === 'organization.member_remove',
    );
    expect(removal?.details).toEqual({ role: 'staff' });
  });
});

function resetTokenFor(email: string): string {
  const mail = [...sentEmails].reverse().find((m) => m.to === email && /reset-password\?token=/.test(m.html));
  const match = mail?.html.match(/reset-password\?token=([^"&\s]+)/);
  if (!match) throw new Error(`no reset email for ${email}`);
  return decodeURIComponent(match[1]);
}

async function requestReset(email: string) {
  expect((await api().post('/api/auth/forgot-password').send({ email })).status).toBe(200);
  // L'envoi part sans être attendu (Lot S) : laisser le mock l'enregistrer.
  await new Promise((r) => setTimeout(r, 20));
  return resetTokenFor(email);
}

describe('lot AD — liens de réinitialisation (S4)', () => {
  it('un changement de mot de passe périme les liens envoyés avant', async () => {
    const user = await signup('cyclist');
    const token = await requestReset(user.email);
    const change = await api()
      .post('/api/auth/change-password')
      .set(auth(user.token))
      .send({ currentPassword: TEST_PASSWORD, newPassword: 'Changed1Pass' });
    expect(change.status).toBe(200);
    const reset = await api().post('/api/auth/reset-password').send({ token, newPassword: 'Attacker1Pass' });
    expect(reset.status).toBe(400);
    expect((await api().post('/api/auth/login').send({ email: user.email, password: 'Changed1Pass' })).status).toBe(200);
  });

  it('un même lien envoyé deux fois en même temps ne passe qu’une fois', async () => {
    const user = await signup('cyclist');
    const token = await requestReset(user.email);
    const [a, b] = await Promise.all([
      api().post('/api/auth/reset-password').send({ token, newPassword: 'FirstNew1Pass' }),
      api().post('/api/auth/reset-password').send({ token, newPassword: 'SecondNew1Pass' }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 400]);
    const winner = a.status === 200 ? 'FirstNew1Pass' : 'SecondNew1Pass';
    const loser = a.status === 200 ? 'SecondNew1Pass' : 'FirstNew1Pass';
    expect((await api().post('/api/auth/login').send({ email: user.email, password: winner })).status).toBe(200);
    expect((await api().post('/api/auth/login').send({ email: user.email, password: loser })).status).not.toBe(200);
  });
});

describe('lot AD — avis d’une fiche fermée (S5)', () => {
  it('liste et statistiques : 410 pour une fiche fermée, 404 pour un site inconnu, 400 sans site', async () => {
    const { concierge } = await createApprovedConcierge(1);
    expect((await api().get('/api/reviews').query({ concierge_id: concierge.id })).status).toBe(200);
    await prisma.conciergeService.update({ where: { id: concierge.id }, data: { deletedAt: new Date() } });
    expect((await api().get('/api/reviews').query({ concierge_id: concierge.id })).status).toBe(410);
    expect((await api().get('/api/reviews/stats').query({ concierge_id: concierge.id })).status).toBe(410);
    expect((await api().get('/api/reviews').query({ concierge_id: '00000000-0000-4000-8000-000000000000' })).status).toBe(404);
    expect((await api().get('/api/reviews/stats').query({ concierge_id: 'pas-un-id' })).status).toBe(404);
    expect((await api().get('/api/reviews')).status).toBe(400);
  });
});
