import { describe, it, expect, afterAll } from 'vitest';
import { api, signup, auth, ADMIN_CODE, createApprovedConcierge, window, TEST_PASSWORD, refreshCookie } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { env, assertInactiveAccountRetention } from '../src/env.js';
import { sentEmails, failingEmailRecipients, mediatorNoticeHtml } from '../src/email.js';
import { markActive, processInactiveAccounts, INACTIVITY_NOTICE_DAYS } from '../src/inactivity.js';
import { productionReadiness } from '../src/integrations.js';
import { DEFAULT_SETTINGS, getSettings } from '../src/platformSettings.js';

const DAY = 86_400_000;
const DAYS = 1095;
const ago = (days: number) => new Date(Date.now() - days * DAY);

/** Recule l'activité d'un compte (et éventuellement pose un avertissement ancien). */
async function backdate(userId: string, inactiveDays: number, noticeDaysAgo: number | null = null) {
  await prisma.user.update({
    where: { id: userId },
    data: { lastActiveAt: ago(inactiveDays), inactivityNoticeAt: noticeDaysAgo === null ? null : ago(noticeDaysAgo) },
  });
}

const userRow = (id: string) => prisma.user.findUniqueOrThrow({ where: { id } });

describe('Lot AK — D5 : durées de conservation', () => {
  it('défauts : passages 90 j, IP/email d’audit 365 j, comptes inactifs 3 ans', () => {
    // Le .env de test ne les fixe pas : ce sont les défauts du code.
    if (!process.env.ACCESS_ENTRY_RETENTION_DAYS) expect(env.accessEntryRetentionDays).toBe(90);
    if (!process.env.AUDIT_PERSONAL_DATA_RETENTION_DAYS) expect(env.auditPersonalDataRetentionDays).toBe(365);
    if (!process.env.INACTIVE_ACCOUNT_RETENTION_DAYS) expect(env.inactiveAccountRetentionDays).toBe(1095);
  });

  it('INACTIVE_ACCOUNT_RETENTION_DAYS : 0 (coupé) ou au moins un an', () => {
    expect(() => assertInactiveAccountRetention(0)).not.toThrow();
    expect(() => assertInactiveAccountRetention(365)).not.toThrow();
    expect(() => assertInactiveAccountRetention(364)).toThrow(/INACTIVE_ACCOUNT_RETENTION_DAYS/);
    expect(() => assertInactiveAccountRetention(30)).toThrow();
  });
});

describe('Lot AK — D5 : activité des comptes', () => {
  it('la connexion et le rafraîchissement notent l’activité et retirent l’avertissement', async () => {
    const cyclist = await signup('cyclist');
    await backdate(cyclist.userId, 1000, 5);
    const login = await api().post('/api/auth/login').send({ email: cyclist.email, password: TEST_PASSWORD });
    expect(login.status).toBe(200);
    let row = await userRow(cyclist.userId);
    expect(row.lastActiveAt.getTime()).toBeGreaterThan(Date.now() - 60_000);
    expect(row.inactivityNoticeAt).toBeNull();

    await backdate(cyclist.userId, 1000, 5);
    const refreshed = await api().post('/api/auth/refresh').set('Cookie', refreshCookie(login));
    expect(refreshed.status).toBe(200);
    row = await userRow(cyclist.userId);
    expect(row.lastActiveAt.getTime()).toBeGreaterThan(Date.now() - 60_000);
    expect(row.inactivityNoticeAt).toBeNull();
  });

  it('markActive : une écriture par heure au plus, sauf pour retirer un avertissement', async () => {
    const cyclist = await signup('cyclist');
    const first = new Date();
    await prisma.user.update({ where: { id: cyclist.userId }, data: { lastActiveAt: first } });
    await markActive(cyclist.userId, new Date(first.getTime() + 10 * 60_000));
    expect((await userRow(cyclist.userId)).lastActiveAt.getTime()).toBe(first.getTime());

    await prisma.user.update({ where: { id: cyclist.userId }, data: { inactivityNoticeAt: first } });
    const later = new Date(first.getTime() + 20 * 60_000);
    await markActive(cyclist.userId, later);
    const row = await userRow(cyclist.userId);
    expect(row.lastActiveAt.getTime()).toBe(later.getTime());
    expect(row.inactivityNoticeAt).toBeNull();
  });

  it('l’export RGPD rend la date de dernière activité', async () => {
    const cyclist = await signup('cyclist');
    const res = await api().get('/api/profiles/me/export').set(auth(cyclist.token));
    expect(res.status).toBe(200);
    expect(typeof res.body.account.last_active_at).toBe('string');
  });
});

describe('Lot AK — D5 : purge des comptes inactifs', () => {
  it('avertit une fois, 30 jours avant ; la date n’est posée que si l’email est parti', async () => {
    const failing = await signup('cyclist');
    const ok = await signup('cyclist');
    await backdate(failing.userId, DAYS - 10);
    await backdate(ok.userId, DAYS - 10);
    failingEmailRecipients.add(failing.email);
    try {
      await processInactiveAccounts(new Date(), DAYS);
    } finally {
      failingEmailRecipients.delete(failing.email);
    }
    expect((await userRow(failing.userId)).inactivityNoticeAt).toBeNull();
    expect((await userRow(ok.userId)).inactivityNoticeAt).not.toBeNull();
    const notices = sentEmails.filter((m) => m.to === ok.email && /va être supprimé/.test(m.subject));
    expect(notices).toHaveLength(1);

    // Un second passage n'envoie rien de plus ; le compte n'est pas effacé (avertissement récent).
    await processInactiveAccounts(new Date(), DAYS);
    expect(sentEmails.filter((m) => m.to === ok.email && /va être supprimé/.test(m.subject))).toHaveLength(1);
    expect((await userRow(ok.userId)).deletedAt).toBeNull();
  });

  it('n’efface qu’après la durée ET 30 jours d’avertissement ; tracé user.inactive_erase', async () => {
    const recent = await signup('cyclist');
    const due = await signup('cyclist');
    // Inactif depuis plus de 3 ans mais averti il y a 10 jours seulement : gardé.
    await backdate(recent.userId, DAYS + 40, 10);
    await backdate(due.userId, DAYS + 40, INACTIVITY_NOTICE_DAYS + 1);
    const result = await processInactiveAccounts(new Date(), DAYS);
    expect(result.inactive_accounts_erased).toBeGreaterThanOrEqual(1);
    expect((await userRow(recent.userId)).deletedAt).toBeNull();
    const erased = await userRow(due.userId);
    expect(erased.deletedAt).not.toBeNull();
    expect(erased.email).not.toBe(due.email);
    const audit = await prisma.auditLog.findFirst({ where: { action: 'user.inactive_erase', targetId: due.userId } });
    expect(audit).not.toBeNull();
    expect(audit!.actorId).toBeNull();
  });

  it('jamais un admin ; une réservation en cours ou une pénalité due garde le compte', async () => {
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    await backdate(admin.userId, DAYS + 40, INACTIVITY_NOTICE_DAYS + 1);

    const { concierge } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const booked = await api().post('/api/reservations').set(auth(cyclist.token)).send({ concierge_id: concierge.id, ...window(500) });
    await api().post(`/api/payments/${booked.body.id}/confirm`).set(auth(cyclist.token));
    await backdate(cyclist.userId, DAYS + 40, INACTIVITY_NOTICE_DAYS + 1);

    // Un hôte sans site ni réservation, mais avec une pénalité encore due : gardé (dette).
    const debtor = await signup('owner');
    await prisma.hostPenalty.create({ data: { ownerId: debtor.userId, reservationId: booked.body.id, amount: 5, status: 'pending' } });
    await backdate(debtor.userId, DAYS + 40, INACTIVITY_NOTICE_DAYS + 1);

    const result = await processInactiveAccounts(new Date(), DAYS);
    expect((await userRow(admin.userId)).deletedAt).toBeNull();
    expect((await userRow(cyclist.userId)).deletedAt).toBeNull();
    expect(result.inactive_accounts_kept).toBeGreaterThanOrEqual(1);
    expect((await userRow(debtor.userId)).deletedAt).toBeNull();
  });

  it('coupé à 0 : rien n’est fait', async () => {
    const cyclist = await signup('cyclist');
    await backdate(cyclist.userId, DAYS + 40, INACTIVITY_NOTICE_DAYS + 1);
    const result = await processInactiveAccounts(new Date(), 0);
    expect(result).toEqual({ inactive_accounts_notified: 0, inactive_accounts_erased: 0, inactive_accounts_kept: 0 });
    expect((await userRow(cyclist.userId)).deletedAt).toBeNull();
    await backdate(cyclist.userId, 0);
  });
});

describe('Lot AK — D6 : majorité déclarée', () => {
  it('l’inscription sans la case répond par la certification d’âge', async () => {
    const res = await api()
      .post('/api/auth/signup')
      .send({ email: `minor_${Date.now()}@test.com`, password: TEST_PASSWORD, fullName: 'X', role: 'cyclist', acceptTerms: false });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toMatch(/18 ans ou plus/);
  });
});

describe('Lot AK — D7 : médiateur de la consommation', () => {
  const MEDIATOR = { mediator_name: 'Médiateur Test', mediator_url: 'https://mediateur.example', mediator_address: '1 rue du Test, 69001 Lyon' };
  let admin: Awaited<ReturnType<typeof signup>>;

  afterAll(async () => {
    if (admin) {
      await api().patch('/api/config').set(auth(admin.token)).send({ mediator_name: '', mediator_url: '', mediator_address: '' });
    }
  });

  it('se règle par l’admin (https seulement) et est public', async () => {
    admin = await signup('admin', { adminCode: ADMIN_CODE });
    const http = await api().patch('/api/config').set(auth(admin.token)).send({ mediator_url: 'http://mediateur.example' });
    expect(http.status).toBe(400);
    const cyclist = await signup('cyclist');
    const forbidden = await api().patch('/api/config').set(auth(cyclist.token)).send(MEDIATOR);
    expect(forbidden.status).toBe(403);

    const saved = await api().patch('/api/config').set(auth(admin.token)).send(MEDIATOR);
    expect(saved.status).toBe(200);
    const pub = await api().get('/api/config');
    expect(pub.body).toMatchObject(MEDIATOR);
  });

  it('la décision sur un litige rejeté part par email avec le médiateur', async () => {
    admin = admin ?? (await signup('admin', { adminCode: ADMIN_CODE }));
    await api().patch('/api/config').set(auth(admin.token)).send(MEDIATOR);
    const { concierge } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const booked = await api().post('/api/reservations').set(auth(cyclist.token)).send({ concierge_id: concierge.id, ...window(510) });
    await api().post(`/api/payments/${booked.body.id}/confirm`).set(auth(cyclist.token));
    const dispute = await api().post('/api/disputes').set(auth(cyclist.token)).send({ reservation_id: booked.body.id, reason: 'Réclamation <b>test</b>' });
    expect(dispute.status).toBe(201);
    const rejected = await api()
      .post(`/api/disputes/${dispute.body.id}/reject`)
      .set(auth(admin.token))
      .send({ resolution: 'Preuves <script>x</script> insuffisantes' });
    expect(rejected.status).toBe(200);
    const mail = sentEmails.filter((m) => m.to === cyclist.email && /Décision sur votre litige/.test(m.subject)).pop();
    expect(mail).toBeDefined();
    expect(mail!.html).toContain('Médiateur Test');
    expect(mail!.html).toContain('https://mediateur.example');
    expect(mail!.html).not.toContain('<script>');
  });

  it('mention vide tant que le médiateur n’est pas réglé ; valeurs échappées', () => {
    expect(mediatorNoticeHtml({ name: '', url: '', address: '' })).toBe('');
    const html = mediatorNoticeHtml({ name: 'A <b>B</b>', url: 'https://m.example/?a=1&b=2', address: '' });
    expect(html).toContain('A &lt;b&gt;B&lt;/b&gt;');
    expect(html).not.toContain('<b>B</b>');
  });

  it('la liste « prêt pour la mise en ligne » exige le médiateur', async () => {
    const item = (s = DEFAULT_SETTINGS) => productionReadiness(s).find((r) => r.id === 'mediator')!;
    expect(item()).toMatchObject({ required: true, ok: false });
    const settings = await getSettings();
    expect(item({ ...settings, ...MEDIATOR }).ok).toBe(true);
  });
});
