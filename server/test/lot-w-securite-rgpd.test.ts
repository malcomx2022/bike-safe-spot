import { describe, it, expect } from 'vitest';
import {
  api,
  signup,
  auth,
  TEST_PASSWORD,
  uniqueEmail,
  createApprovedConcierge,
  refreshCookie,
  inviteAndAccept,
  markEmailVerified,
} from './helpers.js';
import { prisma } from '../src/prisma.js';
import { env } from '../src/env.js';
import { createPasswordResetToken } from '../src/auth/passwordReset.js';
import { revokeRefreshToken } from '../src/auth/refreshTokens.js';
import { generateTotp } from '../src/auth/totp.js';
import { unknownEmailLocked } from '../src/auth/lockout.js';

// Lot W : sécurité et RGPD (revue du 2026-12-07, constats 7 à 11) — abonnements push retirés
// avec les sessions ; compte de versement retiré à la reprise d'un compte jamais vérifié ; motifs
// de capacité et de blocage exportés et effacés ; facturation d'organisation réservée aux rôles
// owner et billing ; restes du lot S (déconnexion concurrente, IP de tiers à l'export,
// verrouillage des adresses inconnues sans fenêtre de temps).

const endpointFor = (tag: string) => `https://fcm.googleapis.com/fcm/send/w-${tag}-${Date.now()}-${Math.random()}`;

async function subscribe(token: string, endpoint: string) {
  const res = await api().post('/api/push/subscribe').set(auth(token)).send({ endpoint, keys: { p256dh: 'k', auth: 'a' } });
  expect(res.status).toBe(201);
}

const pushCount = (userId: string) => prisma.pushSubscription.count({ where: { userId } });

describe('lot W — notifications push et sessions', () => {
  it('la déconnexion retire l’abonnement push de l’appareil, pas ceux des autres', async () => {
    const acc = await signup('cyclist');
    const login = await api().post('/api/auth/login').send({ email: acc.email, password: TEST_PASSWORD });
    const here = endpointFor('here');
    const other = endpointFor('other');
    await subscribe(acc.token, here);
    await subscribe(acc.token, other);

    const out = await api().post('/api/auth/logout').set('Cookie', refreshCookie(login)).send({ push_endpoint: here });
    expect(out.status).toBe(204);
    expect(await prisma.pushSubscription.findUnique({ where: { endpoint: here } })).toBeNull();
    expect(await prisma.pushSubscription.findUnique({ where: { endpoint: other } })).not.toBeNull();
  });

  it('sans jeton de session reconnu, la déconnexion ne retire aucun abonnement', async () => {
    const acc = await signup('cyclist');
    const endpoint = endpointFor('nocookie');
    await subscribe(acc.token, endpoint);
    expect((await api().post('/api/auth/logout').send({ push_endpoint: endpoint })).status).toBe(204);
    expect(await pushCount(acc.userId)).toBe(1);
  });

  it('changement et réinitialisation du mot de passe retirent tous les abonnements push', async () => {
    const acc = await signup('cyclist');
    await subscribe(acc.token, endpointFor('a'));
    await subscribe(acc.token, endpointFor('b'));
    const changed = await api()
      .post('/api/auth/change-password')
      .set(auth(acc.token))
      .send({ currentPassword: TEST_PASSWORD, newPassword: 'Nouveau123' });
    expect(changed.status).toBe(200);
    expect(await pushCount(acc.userId)).toBe(0);

    await subscribe(changed.body.accessToken, endpointFor('c'));
    const token = await createPasswordResetToken(acc.userId);
    expect((await api().post('/api/auth/reset-password').send({ token, newPassword: 'Encore1234' })).status).toBe(200);
    expect(await pushCount(acc.userId)).toBe(0);
  });

  it('la suspension par un admin retire les abonnements push', async () => {
    const { admin } = await createApprovedConcierge(1);
    const acc = await signup('cyclist');
    await subscribe(acc.token, endpointFor('susp'));
    const res = await api().patch(`/api/admin/users/${acc.userId}/status`).set(auth(admin.token)).send({ is_active: false });
    expect(res.status).toBe(200);
    expect(await pushCount(acc.userId)).toBe(0);
  });

  it('activer la 2FA déconnecte les autres appareils mais garde les abonnements push', async () => {
    const acc = await signup('cyclist');
    await markEmailVerified(acc.email);
    await subscribe(acc.token, endpointFor('mfa'));
    const setup = await api().post('/api/auth/mfa/setup').set(auth(acc.token));
    const secret = setup.body.secret as string;
    const enable = await api().post('/api/auth/mfa/enable').set(auth(acc.token)).send({ code: generateTotp(secret), password: TEST_PASSWORD });
    expect(enable.status).toBe(200);
    expect(await pushCount(acc.userId)).toBe(1);
  });
});

describe('lot W — reprise d’un compte ouvert avec l’adresse d’un tiers', () => {
  it('la réinitialisation d’un compte jamais vérifié retire le compte de versement Stripe', async () => {
    const acc = await signup('owner');
    await prisma.profile.update({ where: { id: acc.userId }, data: { stripeAccountId: 'acct_w_intrus', payoutsEnabled: true } });
    const token = await createPasswordResetToken(acc.userId);
    expect((await api().post('/api/auth/reset-password').send({ token, newPassword: 'Nouveau123' })).status).toBe(200);
    expect(await prisma.profile.findUniqueOrThrow({ where: { id: acc.userId } })).toMatchObject({
      stripeAccountId: null,
      payoutsEnabled: false,
    });
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'auth.password_reset_completed', actorId: acc.userId },
      orderBy: { createdAt: 'desc' },
    });
    expect(audit?.metadata).toMatchObject({ email_verified: true, payout_account_reset: true });
  });

  it('un compte déjà vérifié garde son compte de versement', async () => {
    const acc = await signup('owner');
    await markEmailVerified(acc.email);
    await prisma.profile.update({ where: { id: acc.userId }, data: { stripeAccountId: 'acct_w_legit', payoutsEnabled: true } });
    const token = await createPasswordResetToken(acc.userId);
    expect((await api().post('/api/auth/reset-password').send({ token, newPassword: 'Nouveau123' })).status).toBe(200);
    expect((await prisma.profile.findUniqueOrThrow({ where: { id: acc.userId } })).stripeAccountId).toBe('acct_w_legit');
  });
});

describe('lot W — motifs de capacité et de blocage', () => {
  it('exportés à la personne qui les a saisis, effacés avec son compte, absents du flux iCal ensuite', async () => {
    const { concierge, owner } = await createApprovedConcierge(3);
    // Un membre d'équipe (ici un compte hôte sans site) a saisi un blocage et un changement de
    // capacité sur un site qu'il ne possède pas — le cas d'un site repris par un autre membre.
    const member = await signup('owner');
    const reason = 'Travaux chez moi, rue des Lilas';
    await prisma.capacityBlock.create({
      data: {
        conciergeId: concierge.id,
        startDate: new Date(Date.UTC(2031, 0, 1)),
        endDate: new Date(Date.UTC(2031, 0, 2)),
        spots: 1,
        reason,
        createdById: member.userId,
      },
    });
    await prisma.capacityAuditLog.create({
      data: { conciergeId: concierge.id, changedById: member.userId, oldCapacity: 3, newCapacity: 2, reason: 'Arrêt maladie' },
    });

    const exported = await api().get('/api/profiles/me/export').set(auth(member.token));
    expect(exported.status).toBe(200);
    expect(exported.body.capacity_blocks).toEqual([expect.objectContaining({ reason, spots: 1 })]);
    expect(exported.body.capacity_changes).toEqual([expect.objectContaining({ reason: 'Arrêt maladie', newCapacity: 2 })]);

    const calendarUrl = (await api().get(`/api/concierges/${concierge.id}/calendar-url`).set(auth(owner.token))).body.url as string;
    const feed = () => api().get(calendarUrl.replace(/^https?:\/\/[^/]+/, ''));
    expect((await feed()).text).toContain('Travaux chez moi');

    expect((await api().delete('/api/profiles/me').set(auth(member.token)).send({ password: TEST_PASSWORD })).status).toBe(204);
    expect(await prisma.capacityBlock.count({ where: { createdById: member.userId, reason: { not: null } } })).toBe(0);
    expect(await prisma.capacityAuditLog.count({ where: { changedById: member.userId, reason: { not: null } } })).toBe(0);
    // Le blocage reste (il réserve des places), sans son motif.
    expect(await prisma.capacityBlock.count({ where: { createdById: member.userId } })).toBe(1);
    const after = await feed();
    expect(after.status).toBe(200);
    expect(after.text).not.toContain('Travaux chez moi');
  });
});

async function createOrg(token: string) {
  const res = await api()
    .post('/api/organizations')
    .set(auth(token))
    .send({ name: `Org W ${Date.now()}`, type: 'employer', siret: '12345678901234', vat_number: 'FR12345678901', billing_email: 'compta@test.com' });
  expect(res.status).toBe(201);
  expect(res.body.siret).toBe('12345678901234');
  return res.body.id as string;
}

describe('lot W — facturation de l’organisation', () => {
  it('SIRET, TVA et email de facturation servis aux rôles owner et billing seulement', async () => {
    const owner = await signup('cyclist');
    const orgId = await createOrg(owner.token);
    const members: Record<string, Awaited<ReturnType<typeof signup>>> = {};
    for (const role of ['manager', 'staff', 'billing']) {
      members[role] = await signup('cyclist');
      const accepted = await inviteAndAccept(owner.token, orgId, members[role], role);
      expect(accepted.status).toBe(201);
      if (role === 'billing') expect(accepted.body.billing_email).toBe('compta@test.com');
      else expect(accepted.body).toMatchObject({ siret: null, vat_number: null, billing_email: null, role });
    }

    const view = (token: string) => api().get(`/api/organizations/${orgId}`).set(auth(token));
    expect((await view(owner.token)).body).toMatchObject({ siret: '12345678901234', vat_number: 'FR12345678901', billing_email: 'compta@test.com' });
    expect((await view(members.billing.token)).body.siret).toBe('12345678901234');
    for (const role of ['manager', 'staff']) {
      const res = await view(members[role].token);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ name: expect.any(String), siret: null, vat_number: null, billing_email: null, role });
      const mine = await api().get('/api/organizations/me').set(auth(members[role].token));
      expect(mine.body[0]).toMatchObject({ siret: null, billing_email: null });
    }
    // Hors de l'organisation : 404, comme avant.
    const stranger = await signup('cyclist');
    expect((await view(stranger.token)).status).toBe(404);
  });
});

describe('lot W — restes du lot S', () => {
  it('une déconnexion concurrente à un rafraîchissement ne déconnecte pas les autres appareils', async () => {
    const acc = await signup('cyclist');
    const deviceA = await api().post('/api/auth/login').send({ email: acc.email, password: TEST_PASSWORD });
    const deviceB = await api().post('/api/auth/login').send({ email: acc.email, password: TEST_PASSWORD });
    const cookieA = refreshCookie(deviceA);
    // Déconnexion de A passée entre la lecture et la prise du rafraîchissement : simulée par
    // un jeton révoqué sans successeur (ce que fait la déconnexion).
    await Promise.all([
      api().post('/api/auth/logout').set('Cookie', cookieA).send({}),
      api().post('/api/auth/refresh').set('Cookie', cookieA),
    ]);
    // L'appareil B garde sa session, quel que soit l'ordre d'arrivée.
    expect((await api().post('/api/auth/refresh').set('Cookie', refreshCookie(deviceB))).status).toBe(200);
  });

  it('la déconnexion révoque aussi le successeur d’un jeton tourné juste avant', async () => {
    const acc = await signup('cyclist');
    const login = await api().post('/api/auth/login').send({ email: acc.email, password: TEST_PASSWORD });
    const original = refreshCookie(login);
    const rotated = await api().post('/api/auth/refresh').set('Cookie', original);
    expect(rotated.status).toBe(200);
    // La déconnexion arrive avec l'ancien cookie (requête partie avant la réponse du refresh).
    const presented = decodeURIComponent(original.split(';')[0].split('=').slice(1).join('='));
    expect(await revokeRefreshToken(presented)).toBe(acc.userId);
    expect((await api().post('/api/auth/refresh').set('Cookie', refreshCookie(rotated))).status).toBe(401);
  });

  it('deux rafraîchissements simultanés : la réutilisation révoque toujours la famille', async () => {
    const acc = await signup('cyclist');
    const login = await api().post('/api/auth/login').send({ email: acc.email, password: TEST_PASSWORD });
    const cookie = refreshCookie(login);
    const results = await Promise.all([0, 1].map(() => api().post('/api/auth/refresh').set('Cookie', cookie)));
    const ok = results.filter((r) => r.status === 200);
    expect(ok).toHaveLength(1);
    expect((await api().post('/api/auth/refresh').set('Cookie', refreshCookie(ok[0]))).status).toBe(401);
  });

  it('l’export ne restitue pas l’IP des tentatives de connexion échouées (peut-être d’un tiers)', async () => {
    const acc = await signup('cyclist');
    await prisma.auditLog.create({
      data: { action: 'auth.login_failed', targetType: 'auth', ip: '198.51.100.7', metadata: { email: acc.email, reason: 'unknown_email' } },
    });
    await api().post('/api/auth/login').send({ email: acc.email, password: 'Mauvais123' });
    const res = await api().get('/api/profiles/me/export').set(auth(acc.token));
    const failed = res.body.audit_log.filter((a: { action: string }) => a.action === 'auth.login_failed');
    expect(failed.length).toBeGreaterThanOrEqual(2);
    for (const row of failed) expect(row.ip).toBeNull();
    expect(JSON.stringify(res.body)).not.toContain('198.51.100.7');
    expect(res.body.audit_log[0]).not.toHaveProperty('actorId');
  });

  it('une adresse inconnue se verrouille sur une attaque lente, comme un vrai compte', async () => {
    const email = uniqueEmail('lent');
    // Échecs anciens, hors de la durée de verrouillage : un compte réel les compte encore.
    const old = new Date(Date.now() - 2 * env.authLockDurationMs);
    await prisma.auditLog.createMany({
      data: Array.from({ length: env.authMaxFailedAttempts - 1 }, () => ({
        action: 'auth.login_failed',
        targetType: 'auth',
        createdAt: old,
        metadata: { email, reason: 'unknown_email' },
      })),
    });
    const login = () => api().post('/api/auth/login').send({ email, password: 'Mauvais123' });
    expect((await login()).status).toBe(401);
    expect(await unknownEmailLocked(email)).toBe(true);
    expect((await login()).status).toBe(423);
    // La marque de verrouillage expire comme le verrou d'un compte.
    expect(await unknownEmailLocked(email, new Date(Date.now() + env.authLockDurationMs + 1000))).toBe(false);
  });

  it('un vrai compte et une adresse inconnue : même nombre d’échecs avant le 423', async () => {
    const acc = await signup('cyclist');
    const unknown = uniqueEmail('inconnu-w');
    const statuses = async (email: string) => {
      const out: number[] = [];
      for (let i = 0; i <= env.authMaxFailedAttempts; i++) {
        out.push((await api().post('/api/auth/login').send({ email, password: 'Mauvais123' })).status);
      }
      return out;
    };
    expect(await statuses(unknown)).toEqual(await statuses(acc.email));
  });
});
