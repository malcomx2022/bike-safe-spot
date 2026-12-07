import { describe, it, expect } from 'vitest';
import { api, signup, auth, TEST_PASSWORD, uniqueEmail, createApprovedConcierge, refreshCookie } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { env } from '../src/env.js';
import { verifyPasswordOrDummy, hashPassword } from '../src/auth/password.js';
import { createPasswordResetToken } from '../src/auth/passwordReset.js';
import { ERASED_TEXT } from '../src/gdpr.js';

// Lot S : sécurité et RGPD — photos d'autrui refusées, rotation atomique du refresh, 2FA après
// vérification de l'email, réinitialisation qui vérifie l'adresse, verrouillage des adresses
// inconnues, export complété (sessions, journal, facturation), effacement des textes de fiche et
// des organisations sans autre membre.

const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

async function upload(token: string): Promise<string> {
  const res = await api().post('/api/uploads/images').set(auth(token)).attach('files', PNG_1PX, { filename: 'a.png', contentType: 'image/png' });
  expect(res.status).toBe(201);
  return res.body.urls[0] as string;
}

const verify = (userId: string) => prisma.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } });

describe('lot S — photos d’une fiche', () => {
  it('refuse (400) la photo envoyée par un autre compte, accepte la sienne et celles de l’admin', async () => {
    const { concierge, owner, admin } = await createApprovedConcierge(2);
    const other = await signup('owner');
    const foreign = await upload(other.token);
    const own = await upload(owner.token);

    const refused = await api().patch(`/api/concierges/${concierge.id}`).set(auth(owner.token)).send({ images: [foreign] });
    expect(refused.status).toBe(400);
    expect(refused.body.error).toMatch(/Photo refusée/);

    const accepted = await api().patch(`/api/concierges/${concierge.id}`).set(auth(owner.token)).send({ images: [own] });
    expect(accepted.status).toBe(200);

    // L'admin modère : il peut reprendre une image envoyée par l'hôte.
    const byAdmin = await api().patch(`/api/concierges/${concierge.id}`).set(auth(admin.token)).send({ images: [own, foreign] });
    expect(byAdmin.status).toBe(200);
  });

  it('refuse aussi une photo d’autrui à la création d’une fiche', async () => {
    const host = await signup('owner');
    const other = await signup('owner');
    const foreign = await upload(other.token);
    const res = await api()
      .post('/api/concierges')
      .set(auth(host.token))
      .send({ name: 'Site S', address: '1 rue S', city: 'Paris', capacity: 2, hourly_rate: 2, daily_rate: 10, images: [foreign] });
    expect(res.status).toBe(400);
  });
});

describe('lot S — sessions et authentification', () => {
  it('deux rafraîchissements simultanés du même jeton : un seul passe, la famille est révoquée', async () => {
    const acc = await signup('cyclist');
    const login = await api().post('/api/auth/login').send({ email: acc.email, password: TEST_PASSWORD });
    const cookie = refreshCookie(login);
    const results = await Promise.all([0, 1].map(() => api().post('/api/auth/refresh').set('Cookie', cookie)));
    const ok = results.filter((r) => r.status === 200);
    expect(ok).toHaveLength(1);
    expect(results.filter((r) => r.status === 401)).toHaveLength(1);
    // Le perdant a présenté un jeton déjà tourné : toute la famille tombe, le gagnant compris.
    expect((await api().post('/api/auth/refresh').set('Cookie', refreshCookie(ok[0]))).status).toBe(401);
  });

  it('la 2FA exige une adresse email vérifiée (403)', async () => {
    const acc = await signup('cyclist');
    const setup = await api().post('/api/auth/mfa/setup').set(auth(acc.token));
    expect(setup.status).toBe(403);
    expect(setup.body.error).toMatch(/Confirmez/);
    const enable = await api().post('/api/auth/mfa/enable').set(auth(acc.token)).send({ code: '123456', password: TEST_PASSWORD });
    expect(enable.status).toBe(403);
    await verify(acc.userId);
    expect((await api().post('/api/auth/mfa/setup').set(auth(acc.token))).status).toBe(200);
  });

  it('la réinitialisation vérifie l’adresse et retire une 2FA posée avant cette preuve', async () => {
    const acc = await signup('cyclist');
    await prisma.user.update({ where: { id: acc.userId }, data: { totpEnabled: true, totpSecret: 'JBSWY3DPEHPK3PXP' } });
    await prisma.mfaRecoveryCode.create({ data: { userId: acc.userId, codeHash: await hashPassword('code-secours') } });
    const token = await createPasswordResetToken(acc.userId);
    const res = await api().post('/api/auth/reset-password').send({ token, newPassword: 'Nouveau123' });
    expect(res.status).toBe(200);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: acc.userId } });
    expect(user.emailVerifiedAt).not.toBeNull();
    expect(user.totpEnabled).toBe(false);
    expect(user.totpSecret).toBeNull();
    expect(await prisma.mfaRecoveryCode.count({ where: { userId: acc.userId } })).toBe(0);
    const audit = await prisma.auditLog.findFirst({ where: { action: 'auth.password_reset_completed', actorId: acc.userId }, orderBy: { createdAt: 'desc' } });
    expect(audit?.metadata).toMatchObject({ email_verified: true, mfa_reset: true });
    // Connexion sans code : la 2FA n'est plus exigée.
    expect((await api().post('/api/auth/login').send({ email: acc.email, password: 'Nouveau123' })).status).toBe(200);
  });

  it('un compte déjà vérifié garde sa 2FA à la réinitialisation', async () => {
    const acc = await signup('cyclist');
    await prisma.user.update({ where: { id: acc.userId }, data: { emailVerifiedAt: new Date(), totpEnabled: true, totpSecret: 'JBSWY3DPEHPK3PXP' } });
    const token = await createPasswordResetToken(acc.userId);
    expect((await api().post('/api/auth/reset-password').send({ token, newPassword: 'Nouveau123' })).status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: acc.userId } })).totpEnabled).toBe(true);
  });

  it('une adresse inconnue est verrouillée (423) comme un vrai compte après N échecs', async () => {
    const email = uniqueEmail('inconnu');
    const login = () => api().post('/api/auth/login').send({ email, password: 'Mauvais123' });
    for (let i = 0; i < env.authMaxFailedAttempts; i++) expect((await login()).status).toBe(401);
    expect((await login()).status).toBe(423);
  });

  it('verifyPasswordOrDummy : faux sans empreinte, vrai avec la bonne', async () => {
    expect(await verifyPasswordOrDummy(TEST_PASSWORD, null)).toBe(false);
    expect(await verifyPasswordOrDummy(TEST_PASSWORD, await hashPassword(TEST_PASSWORD))).toBe(true);
    expect(await verifyPasswordOrDummy('Autre1234', await hashPassword(TEST_PASSWORD))).toBe(false);
  });
});

async function createOrg(token: string, extra: Record<string, unknown> = {}) {
  const res = await api()
    .post('/api/organizations')
    .set(auth(token))
    .send({ name: `Org S ${Date.now()}`, type: 'employer', ...extra });
  expect(res.status).toBe(201);
  // Une organisation créée attend la validation d'un admin ; l'invitation exige qu'elle soit active.
  await prisma.organization.update({ where: { id: res.body.id }, data: { status: 'active' } });
  return res.body.id as string;
}

describe('lot S — invitations et export', () => {
  it('invitations reçues : organisation masquée tant que l’adresse n’est pas vérifiée', async () => {
    const orgOwner = await signup('owner');
    await verify(orgOwner.userId);
    const orgId = await createOrg(orgOwner.token);
    const invitee = await signup('cyclist');
    expect((await api().post(`/api/organizations/${orgId}/invitations`).set(auth(orgOwner.token)).send({ email: invitee.email, role: 'staff' })).status).toBe(201);

    const masked = await api().get('/api/organizations/invitations/mine').set(auth(invitee.token));
    expect(masked.status).toBe(200);
    expect(masked.body.invitations[0].org_name).toBeNull();
    const exportMasked = await api().get('/api/profiles/me/export').set(auth(invitee.token));
    expect(exportMasked.body.organization_invitations[0].org.name).toBeNull();

    await verify(invitee.userId);
    const shown = await api().get('/api/organizations/invitations/mine').set(auth(invitee.token));
    expect(shown.body.invitations[0].org_name).toMatch(/^Org S/);
  });

  it('l’export restitue sessions, journal et coordonnées de facturation (owner), jamais de jeton', async () => {
    const acc = await signup('owner');
    await createOrg(acc.token, { siret: '12345678901234', billing_email: 'facturation@test.com' });
    await api().post('/api/auth/login').send({ email: acc.email, password: 'Mauvais123' });
    const res = await api().get('/api/profiles/me/export').set(auth(acc.token));
    expect(res.status).toBe(200);
    expect(res.body.sessions.length).toBeGreaterThan(0);
    expect(Object.keys(res.body.sessions[0]).sort()).toEqual(['createdAt', 'createdByIp', 'expiresAt', 'revokedAt'].sort());
    expect(res.body.audit_log.some((a: { action: string }) => a.action === 'auth.login_failed')).toBe(true);
    expect(res.body.audit_log[0].metadata).toBeUndefined();
    expect(res.body.organizations[0].org).toMatchObject({ siret: '12345678901234', billingEmail: 'facturation@test.com' });
    const raw = JSON.stringify(res.body);
    expect(raw).not.toMatch(/tokenHash|passwordHash|totpSecret/);
  });
});

describe('lot S — effacement', () => {
  it('efface le motif de remise, les motifs de rejet et le nom des fiches fermées au journal', async () => {
    const { concierge, owner } = await createApprovedConcierge(2);
    const cyclist = await signup('cyclist');
    const r = await prisma.reservation.create({
      data: {
        cyclistId: cyclist.userId,
        conciergeId: concierge.id,
        startDate: new Date(Date.UTC(2031, 5, 1, 9)),
        endDate: new Date(Date.UTC(2031, 5, 1, 11)),
        totalAmount: 4,
        status: 'cancelled',
        paymentStatus: 'pending',
        bookedHourlyRate: 2,
        bookedDailyRate: 15,
        bookedCancellationCutoffHours: 24,
        bookedCancellationFeeRate: 0,
      },
    });
    const penalty = await prisma.hostPenalty.create({
      data: { ownerId: owner.userId, reservationId: r.id, amount: 5, status: 'waived', waivedAt: new Date(), waiveReason: 'Hospitalisé ce jour-là' },
    });
    await prisma.auditLog.createMany({
      data: [
        { action: 'concierge.reject', targetType: 'concierge', targetId: concierge.id, metadata: { reason: 'Photo du domicile', name: 'Chez Jean' } },
        { action: 'concierge.update', targetType: 'concierge', targetId: concierge.id, metadata: { name: 'Chez Jean', city: 'Lyon' } },
      ],
    });

    expect((await api().delete('/api/profiles/me').set(auth(owner.token)).send({ password: TEST_PASSWORD })).status).toBe(204);

    expect((await prisma.hostPenalty.findUniqueOrThrow({ where: { id: penalty.id } })).waiveReason).toBe(ERASED_TEXT);
    const rows = await prisma.auditLog.findMany({ where: { targetId: concierge.id, action: { in: ['concierge.reject', 'concierge.update'] } } });
    for (const row of rows) {
      expect(row.metadata).not.toHaveProperty('reason');
      expect(row.metadata).not.toHaveProperty('name');
      expect(row.metadata).not.toHaveProperty('city');
    }
  });

  it('fiche supprimée par l’hôte : nom et ville retirés du journal, audit de suppression sans nom', async () => {
    const { concierge, owner } = await createApprovedConcierge(1);
    await prisma.auditLog.create({ data: { action: 'concierge.update', targetType: 'concierge', targetId: concierge.id, metadata: { name: 'Garage privé', city: 'Nantes' } } });
    expect((await api().delete(`/api/concierges/${concierge.id}`).set(auth(owner.token))).status).toBe(204);
    const update = await prisma.auditLog.findFirstOrThrow({ where: { action: 'concierge.update', targetId: concierge.id } });
    expect(update.metadata).toEqual({});
    const del = await prisma.auditLog.findFirstOrThrow({ where: { action: 'concierge.delete', targetId: concierge.id } });
    expect(del.metadata).not.toHaveProperty('name');
  });

  it('organisation sans autre membre : suspendue, email de facturation effacé, SIRET gardé si une facture a été émise', async () => {
    const a = await signup('owner');
    const orgA = await createOrg(a.token, { siret: '11111111111111', vat_number: 'FR11111111111', billing_email: 'a@test.com' });
    const b = await signup('owner');
    const orgB = await createOrg(b.token, { siret: '22222222222222', vat_number: 'FR22222222222', billing_email: 'b@test.com' });
    await prisma.invoice.create({
      data: { orgId: orgB, number: `S-${Date.now()}`, periodStart: new Date(), periodEnd: new Date(), amountHt: 10, vatAmount: 2, status: 'paid', issuedAt: new Date() },
    });

    for (const acc of [a, b]) expect((await api().delete('/api/profiles/me').set(auth(acc.token)).send({ password: TEST_PASSWORD })).status).toBe(204);

    const oa = await prisma.organization.findUniqueOrThrow({ where: { id: orgA } });
    expect(oa).toMatchObject({ status: 'suspended', billingEmail: null, siret: null, vatNumber: null });
    const ob = await prisma.organization.findUniqueOrThrow({ where: { id: orgB } });
    expect(ob).toMatchObject({ status: 'suspended', billingEmail: null, siret: '22222222222222', vatNumber: 'FR22222222222' });
  });

  it('les tentatives de connexion sur l’adresse effacée perdent IP et email', async () => {
    const acc = await signup('cyclist');
    await prisma.auditLog.create({ data: { action: 'auth.login_failed', targetType: 'auth', ip: '203.0.113.9', metadata: { email: acc.email, reason: 'unknown_email' } } });
    expect((await api().delete('/api/profiles/me').set(auth(acc.token)).send({ password: TEST_PASSWORD })).status).toBe(204);
    const rows = await prisma.auditLog.findMany({ where: { action: 'auth.login_failed', ip: '203.0.113.9' } });
    expect(rows.filter((r) => (r.metadata as { email?: string } | null)?.email === acc.email)).toHaveLength(0);
  });
});
