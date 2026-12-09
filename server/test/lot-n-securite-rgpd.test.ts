import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { api, signup, auth, ADMIN_CODE, TEST_PASSWORD, uniqueEmail, createApprovedConcierge, inviteAndAccept, pinCommissionRate, window, type Account } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { app } from '../src/app.js';
import { ensurePassPlans } from '../src/passPlans.js';
import { purgeOrphanUploads, ORPHAN_UPLOAD_HOURS } from '../src/retention.js';
import { UPLOAD_DAILY_MAX } from '../src/routes/uploads.js';
import { closeUserStreams, trackStream } from '../src/events.js';

// Lot N : sécurité et RGPD — sites d'un membre parti, motifs libres effacés du journal, avis
// publics sans identifiants, nom borné, accusé employeur sans texte saisi, quota et purge des
// images, export d'audit tracé et refusé au-delà du plafond, jetons d'accès coupés au
// changement de mot de passe, flux SSE coupés à la suspension, emails sans casse.

const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const HOUR = 3_600_000;
let day = 3100;

beforeAll(async () => {
  await pinCommissionRate(0.15, 0);
  await ensurePassPlans();
});

async function createOrg(token: string) {
  const res = await api().post('/api/organizations').set(auth(token)).send({ name: `Org N ${Date.now()}`, type: 'operator' });
  expect(res.status).toBe(201);
  return res.body.id as string;
}

describe('lot N — organisations', () => {
  it('le membre qui quitte l’organisation emporte ses sites (détachés, clé PIN renouvelée)', async () => {
    const orgOwner = await signup('owner');
    const orgId = await createOrg(orgOwner.token);
    const { concierge, owner: host } = await createApprovedConcierge(3);
    expect((await inviteAndAccept(orgOwner.token, orgId, host, 'manager')).status).toBe(201);
    const attach = await api().post(`/api/organizations/${orgId}/sites`).set(auth(host.token)).send({ concierge_id: concierge.id });
    expect(attach.status).toBe(201);

    const leave = await api().delete(`/api/organizations/${orgId}/members/${host.userId}`).set(auth(host.token));
    expect(leave.status).toBe(204);

    const site = await prisma.conciergeService.findUniqueOrThrow({ where: { id: concierge.id } });
    expect(site.orgId).toBeNull();
    const sites = await api().get(`/api/organizations/${orgId}/sites`).set(auth(orgOwner.token));
    expect(sites.body.map((s: { id: string }) => s.id)).not.toContain(concierge.id);
    expect(await prisma.sitePinKeyRotation.count({ where: { conciergeId: concierge.id } })).toBeGreaterThan(0);
    const detach = await prisma.auditLog.findFirst({ where: { action: 'organization.site_detach', targetId: orgId } });
    expect(detach?.metadata).toMatchObject({ concierge_id: concierge.id, reason: 'member_left' });
  });

  it('le dernier owner d’une organisation qui a d’autres membres ne peut pas effacer son compte (409)', async () => {
    const orgOwner = await signup('owner');
    const orgId = await createOrg(orgOwner.token);
    const staff = await signup('cyclist');
    expect((await inviteAndAccept(orgOwner.token, orgId, staff, 'staff')).status).toBe(201);

    const blocked = await api().delete('/api/profiles/me').set(auth(orgOwner.token)).send({ password: TEST_PASSWORD });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toMatch(/dernier owner/);

    // Seul dans son organisation : rien ne bloque.
    const solo = await signup('owner');
    await createOrg(solo.token);
    const soloRes = await api().delete('/api/profiles/me').set(auth(solo.token)).send({ password: TEST_PASSWORD });
    expect(soloRes.status).toBe(204);
  });
});

describe('lot N — effacement : motifs libres du journal d’audit', () => {
  it('suspension et coupure d’accès : le motif disparaît, l’action reste', async () => {
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    const { concierge } = await createApprovedConcierge(5);
    await prisma.conciergeService.update({ where: { id: concierge.id }, data: { monthlyRate: 24.9 } });
    const cyclist = await signup('cyclist');
    const sub = await api().post('/api/passes').set(auth(cyclist.token)).send({ plan_code: 'monthly', concierge_id: concierge.id, immediate_start: true });
    expect(sub.status).toBe(201);
    const passId = sub.body.pass.id as string;
    const revoke = await api().post(`/api/access/passes/${passId}/revoke`).set(auth(admin.token)).send({ reason: 'Vu forcer la porte, M. Dupont' });
    expect(revoke.status).toBe(200);
    await api().patch(`/api/admin/users/${cyclist.userId}/status`).set(auth(admin.token)).send({ is_active: false, reason: 'Insultes au personnel' });
    await api().patch(`/api/admin/users/${cyclist.userId}/status`).set(auth(admin.token)).send({ is_active: true, reason: 'Excuses reçues' });
    // Pass terminé (et sa période) : plus rien ne retient l'effacement.
    await prisma.pass.update({ where: { id: passId }, data: { status: 'cancelled' } });
    await prisma.reservation.updateMany({ where: { passId }, data: { status: 'completed' } });

    const login = await api().post('/api/auth/login').send({ email: cyclist.email, password: TEST_PASSWORD });
    const erased = await api().delete('/api/profiles/me').set(auth(login.body.accessToken)).send({ password: TEST_PASSWORD });
    expect(erased.status).toBe(204);

    const rows = await prisma.auditLog.findMany({
      where: { OR: [{ targetId: cyclist.userId, action: { in: ['user.suspend', 'user.reactivate'] } }, { targetId: passId, action: 'access.revoke' }] },
    });
    expect(rows.map((r) => r.action).sort()).toEqual(['access.revoke', 'user.reactivate', 'user.suspend']);
    for (const r of rows) expect(r.metadata).not.toHaveProperty('reason');
    expect(rows.find((r) => r.action === 'access.revoke')?.metadata).toMatchObject({ concierge_id: concierge.id });
  });
});

describe('lot N — avis publics', () => {
  async function reviewed() {
    const { concierge, owner, admin } = await createApprovedConcierge(3);
    const cyclist = await signup('cyclist');
    const r = await api().post('/api/reservations').set(auth(cyclist.token)).send({ concierge_id: concierge.id, ...window(day++) });
    await prisma.reservation.update({ where: { id: r.body.id }, data: { status: 'completed' } });
    const created = await api().post('/api/reviews').set(auth(cyclist.token)).send({ reservation_id: r.body.id, rating: 5, comment: 'Parfait' });
    expect(created.status).toBe(201);
    return { concierge, owner, admin, cyclist, reviewId: created.body.id as string };
  }

  it('la liste ne sert ni l’identifiant du cycliste ni sa réservation ; is_mine pour l’auteur', async () => {
    const { concierge, cyclist } = await reviewed();
    const anon = await api().get(`/api/reviews?concierge_id=${concierge.id}`);
    expect(anon.status).toBe(200);
    expect(anon.body[0]).not.toHaveProperty('cyclist_id');
    expect(anon.body[0]).not.toHaveProperty('reservation_id');
    expect(anon.body[0]).not.toHaveProperty('email');
    expect(anon.body[0]).toMatchObject({ rating: 5, cyclist_name: 'Test User', is_mine: false });

    const mine = await api().get(`/api/reviews?concierge_id=${concierge.id}`).set(auth(cyclist.token));
    expect(mine.body[0].is_mine).toBe(true);
    const other = await signup('cyclist');
    expect((await api().get(`/api/reviews?concierge_id=${concierge.id}`).set(auth(other.token))).body[0].is_mine).toBe(false);
  });

  it('la suppression d’un avis par un admin est tracée ; un tiers reçoit 403', async () => {
    const { admin, reviewId } = await reviewed();
    const stranger = await signup('cyclist');
    expect((await api().delete(`/api/reviews/${reviewId}`).set(auth(stranger.token))).status).toBe(403);
    expect((await api().delete(`/api/reviews/${reviewId}`).set(auth(admin.token))).status).toBe(204);
    const audit = await prisma.auditLog.findFirst({ where: { action: 'review.delete', targetId: reviewId } });
    expect(audit).toMatchObject({ actorId: admin.userId, targetType: 'review' });
    expect(audit?.metadata).not.toHaveProperty('comment');
    expect((await api().delete(`/api/reviews/${reviewId}`).set(auth(admin.token))).status).toBe(404);
  });
});

describe('lot N — comptes', () => {
  it('nom borné à l’inscription et au profil', async () => {
    const long = 'x'.repeat(101);
    const res = await api()
      .post('/api/auth/signup')
      .send({ email: uniqueEmail('n'), password: TEST_PASSWORD, fullName: long, role: 'cyclist', acceptTerms: true });
    expect(res.status).toBe(400);
    const me = await signup('cyclist');
    expect((await api().patch('/api/profiles/me').set(auth(me.token)).send({ full_name: long })).status).toBe(400);
    expect((await api().patch('/api/profiles/me').set(auth(me.token)).send({ full_name: '  Camille  ' })).status).toBe(200);
  });

  it('l’email ne dépend plus de la casse : inscription, doublon, connexion', async () => {
    const email = uniqueEmail('Casse').replace('casse', 'Casse');
    const res = await api()
      .post('/api/auth/signup')
      .send({ email: `  ${email.toUpperCase()} `, password: TEST_PASSWORD, fullName: 'Casse', role: 'cyclist', acceptTerms: true });
    expect(res.status).toBe(201);
    expect(res.body.user.email).toBe(email.toLowerCase());
    const dup = await api()
      .post('/api/auth/signup')
      .send({ email: email.toLowerCase(), password: TEST_PASSWORD, fullName: 'Casse', role: 'cyclist', acceptTerms: true });
    expect(dup.status).toBe(409);
    expect((await api().post('/api/auth/login').send({ email: email.toUpperCase(), password: TEST_PASSWORD })).status).toBe(200);
  });

  it('un ancien compte écrit avec une autre casse se connecte toujours', async () => {
    const acc = await signup('cyclist');
    const legacy = `Ancien_${acc.email}`;
    await prisma.user.update({ where: { id: acc.userId }, data: { email: legacy } });
    expect((await api().post('/api/auth/login').send({ email: legacy.toLowerCase(), password: TEST_PASSWORD })).status).toBe(200);
  });

  it('un changement de mot de passe coupe aussi les jetons d’accès déjà émis', async () => {
    const acc = await signup('cyclist');
    const before = acc.token;
    await new Promise((r) => setTimeout(r, 1100));
    const changed = await api()
      .post('/api/auth/change-password')
      .set(auth(before))
      .send({ currentPassword: TEST_PASSWORD, newPassword: 'Nouveau1234' });
    expect(changed.status).toBe(200);
    expect((await api().get('/api/auth/me').set(auth(before))).status).toBe(401);
    expect((await api().get('/api/auth/me').set(auth(changed.body.accessToken))).status).toBe(200);
  });
});

describe('lot N — accusé de réception employeur', () => {
  const lead = (extra: Record<string, unknown> = {}) => ({
    company: 'Acme',
    contact_name: 'Camille',
    email: uniqueEmail('lead'),
    employees: 50,
    ...extra,
  });

  it('aucun texte saisi dans l’accusé ; un seul par adresse et par 24 h', async () => {
    const { employerLeadConfirmationEmailHtml } = await import('../src/email.js');
    const html = employerLeadConfirmationEmailHtml();
    expect(html).not.toMatch(/Acme|Camille/);

    const emailMod = await import('../src/email.js');
    const { vi } = await import('vitest');
    const spy = vi.spyOn(emailMod, 'sendEmail');
    const target = uniqueEmail('victime');
    try {
      for (const company of ['Spam 1', 'Spam 2', 'Spam 3']) {
        expect((await api().post('/api/employer-leads').send(lead({ email: target, company }))).status).toBe(201);
      }
      const acks = spy.mock.calls.filter(([m]) => (m as { to: string }).to === target.toLowerCase());
      expect(acks).toHaveLength(1);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('lot N — images envoyées', () => {
  const upload = (token: string, n = 1) => {
    let req = api().post('/api/uploads/images').set(auth(token));
    for (let i = 0; i < n; i++) req = req.attach('files', PNG_1PX, { filename: `p${i}.png`, contentType: 'image/png' });
    return req;
  };

  it('quota par compte sur 24 h (429)', async () => {
    const owner = await signup('owner');
    const res = await upload(owner.token);
    expect(res.status).toBe(201);
    const row = await prisma.uploadedImage.findUniqueOrThrow({ where: { ref: res.body.urls[0] } });
    await prisma.uploadedImage.createMany({
      data: Array.from({ length: UPLOAD_DAILY_MAX - 1 }, (_, i) => ({ ref: `/uploads/quota-${row.id}-${i}.png`, uploaderId: owner.userId })),
    });
    const over = await upload(owner.token);
    expect(over.status).toBe(429);
    expect((await upload((await signup('cyclist')).token)).status).toBe(403);
  });

  it('une image jamais rattachée est purgée ; une image d’une fiche reste', async () => {
    const { concierge, owner } = await createApprovedConcierge(2);
    const res = await upload(owner.token, 2);
    const [kept, orphan] = res.body.urls as string[];
    const upd = await api().patch(`/api/concierges/${concierge.id}`).set(auth(owner.token)).send({ images: [kept] });
    expect(upd.status).toBe(200);
    const old = new Date(Date.now() - (ORPHAN_UPLOAD_HOURS + 1) * HOUR);
    await prisma.uploadedImage.updateMany({ where: { ref: { in: [kept, orphan] } }, data: { createdAt: old } });

    expect(await purgeOrphanUploads()).toBeGreaterThanOrEqual(1);
    expect(await prisma.uploadedImage.findUnique({ where: { ref: orphan } })).toBeNull();
    expect(await prisma.uploadedImage.findUnique({ where: { ref: kept } })).not.toBeNull();
    expect((await api().get(orphan)).status).toBe(404);
    expect((await api().get(kept)).status).toBe(200);
  });
});

describe('lot N — export du journal d’audit', () => {
  it('tracé (audit.export) ; période invalide 400 ; réservé aux admins', async () => {
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    const res = await api().get('/api/admin/audit-logs/export.csv?action=auth.signup').set(auth(admin.token));
    expect(res.status).toBe(200);
    const row = await prisma.auditLog.findFirst({ where: { action: 'audit.export', actorId: admin.userId } });
    expect(row?.metadata).toMatchObject({ filters: { action: 'auth.signup' } });
    expect((await api().get('/api/admin/audit-logs/export.csv?from=pas-une-date').set(auth(admin.token))).status).toBe(400);
    expect((await api().get('/api/admin/audit-logs/export.csv').set(auth((await signup('owner')).token))).status).toBe(403);
  });

  it('au-delà du plafond : 413, jamais un fichier tronqué', async () => {
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    const csv = await import('../src/csv.js');
    const { vi } = await import('vitest');
    const spy = vi.spyOn(prisma.auditLog, 'count').mockResolvedValueOnce(csv.CSV_EXPORT_MAX_ROWS + 1);
    try {
      const res = await api().get('/api/admin/audit-logs/export.csv').set(auth(admin.token));
      expect(res.status).toBe(413);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('lot N — flux SSE des approbations', () => {
  let server: http.Server;
  let base: string;
  beforeAll(async () => {
    server = http.createServer(app);
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(
    () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  );

  /** Ouvre le flux avec un ticket ; se résout à la fin du flux. */
  async function openStream(account: Account) {
    const t = await api().post('/api/concierges/approvals/ticket').set(auth(account.token));
    expect(t.status).toBe(200);
    let opened!: () => void;
    const ready = new Promise<void>((r) => (opened = r));
    const ended = new Promise<void>((resolve) => {
      http.get(`${base}/api/concierges/approvals/stream?ticket=${encodeURIComponent(t.body.ticket)}`, (res) => {
        res.on('data', (chunk: Buffer) => {
          if (chunk.toString().includes('event: ready')) opened();
        });
        res.on('end', () => resolve());
        res.on('close', () => resolve());
      });
    });
    await ready;
    // Enveloppé : une fonction async qui renverrait la promesse l'attendrait elle-même.
    return { ended };
  }

  it('la suspension du compte ferme son flux ouvert', async () => {
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    const owner = await signup('owner');
    const { ended } = await openStream(owner);
    const res = await api().patch(`/api/admin/users/${owner.userId}/status`).set(auth(admin.token)).send({ is_active: false });
    expect(res.status).toBe(200);
    await expect(Promise.race([ended.then(() => 'fermé'), new Promise((r) => setTimeout(() => r('ouvert'), 3000))])).resolves.toBe('fermé');
  });

  it('closeUserStreams ne ferme que les flux du compte visé', () => {
    const closed: string[] = [];
    const untrackA = trackStream({ end: () => closed.push('a') }, 'user-a');
    const untrackB = trackStream({ end: () => closed.push('b') }, 'user-b');
    expect(closeUserStreams('user-a')).toBe(1);
    expect(closed).toEqual(['a']);
    untrackA();
    untrackB();
    expect(closeUserStreams('user-b')).toBe(0);
  });
});
