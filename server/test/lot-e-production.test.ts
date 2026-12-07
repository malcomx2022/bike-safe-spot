import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { api, signup, auth, createApprovedConcierge, window, pinCommissionRate } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { failingEmailRecipients, sentEmails } from '../src/email.js';
import { sendOverstayReminders } from '../src/overstay.js';
import { runPenaltyRecovery } from '../src/penaltyRecovery.js';
import { resolveNodeEnv, assertProductionEmail, assertProductionUrls } from '../src/env.js';
import { planSeedAdmin, seedAdminEmail, DEV_SEED_ADMIN_PASSWORD } from '../src/seedAdmin.js';
import { scheduleJob, stopSchedulers, startupDelayMs, STARTUP_DELAY_MIN_MS, STARTUP_DELAY_MAX_MS } from '../src/scheduler.js';
import { trackStream, closeStreams } from '../src/events.js';

// Lot E — prêt pour la production : garde-fous de démarrage, seed sans mot de passe par défaut,
// tâches planifiées qui survivent aux redéploiements, mises en demeure seulement si l'email est
// parti, arrêt propre (flux SSE fermés).

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describe('NODE_ENV obligatoire pour le serveur compilé', () => {
  it('refuse un serveur compilé sans NODE_ENV', () => {
    expect(() => resolveNodeEnv(undefined, true)).toThrow(/NODE_ENV is required/);
    expect(() => resolveNodeEnv('  ', true)).toThrow(/NODE_ENV is required/);
  });

  it('garde le défaut development pour tsx (dev, seed, tests)', () => {
    expect(resolveNodeEnv(undefined, false)).toBe('development');
  });

  it('refuse une valeur inconnue, même en dev', () => {
    expect(() => resolveNodeEnv('prod', true)).toThrow(/not supported/);
    expect(() => resolveNodeEnv('staging', false)).toThrow(/not supported/);
  });

  it('accepte les trois valeurs connues (lot R : le compilé hors production sur opt-in seulement)', () => {
    for (const v of ['development', 'test', 'production'] as const) expect(resolveNodeEnv(v, false)).toBe(v);
    for (const v of ['development', 'test', 'production'] as const) expect(resolveNodeEnv(v, true, true)).toBe(v);
    expect(resolveNodeEnv('production', true)).toBe('production');
  });
});

describe('emails réels en production', () => {
  const prod = { nodeEnv: 'production', emailFrom: 'BikeConciergerie <noreply@example.org>', allowMockEmails: false };

  it('exige RESEND_API_KEY', () => {
    expect(() => assertProductionEmail({ ...prod, resendApiKey: '' })).toThrow(/RESEND_API_KEY/);
    expect(() => assertProductionEmail({ ...prod, resendApiKey: 're_x' })).not.toThrow();
  });

  it("refuse l'expéditeur de test de Resend", () => {
    expect(() =>
      assertProductionEmail({ ...prod, resendApiKey: 're_x', emailFrom: 'BikeConciergerie <onboarding@resend.dev>' }),
    ).toThrow(/EMAIL_FROM/);
  });

  it('laisse passer une démo explicite et tout ce qui n’est pas la production', () => {
    expect(() => assertProductionEmail({ ...prod, resendApiKey: '', allowMockEmails: true })).not.toThrow();
    expect(() => assertProductionEmail({ ...prod, nodeEnv: 'development', resendApiKey: '' })).not.toThrow();
  });
});

describe('URLs publiques en production', () => {
  const ok = 'https://app.example.org';

  it('exige CORS_ORIGIN et APP_URL en https public', () => {
    expect(() => assertProductionUrls({ nodeEnv: 'production', corsOrigin: ok, appUrl: ok })).not.toThrow();
    expect(() => assertProductionUrls({ nodeEnv: 'production', corsOrigin: undefined, appUrl: ok })).toThrow(/CORS_ORIGIN/);
    expect(() => assertProductionUrls({ nodeEnv: 'production', corsOrigin: ok, appUrl: 'http://app.example.org' })).toThrow(/APP_URL/);
    expect(() => assertProductionUrls({ nodeEnv: 'production', corsOrigin: 'https://localhost:8080', appUrl: ok })).toThrow(/CORS_ORIGIN/);
    expect(() => assertProductionUrls({ nodeEnv: 'production', corsOrigin: 'pas une url', appUrl: ok })).toThrow(/CORS_ORIGIN/);
  });

  it('ne contrôle rien hors production', () => {
    expect(() => assertProductionUrls({ nodeEnv: 'development' })).not.toThrow();
  });
});

describe('admin du seed', () => {
  const strong = 'Un-Mot2Passe-Solide';

  it('garde les identifiants de démo hors production', () => {
    expect(seedAdminEmail('development', undefined)).toBe('admin@bikeconciergerie.com');
    expect(planSeedAdmin({ nodeEnv: 'development', email: undefined, emailExists: false, anyAdmin: false })).toEqual({
      action: 'create',
      email: 'admin@bikeconciergerie.com',
      password: DEV_SEED_ADMIN_PASSWORD,
    });
  });

  it('en production, échoue sans identifiants tant qu’aucun admin n’existe', () => {
    expect(seedAdminEmail('production', undefined)).toBe('');
    expect(() => planSeedAdmin({ nodeEnv: 'production', emailExists: false, anyAdmin: false })).toThrow(/SEED_ADMIN_EMAIL/);
    expect(planSeedAdmin({ nodeEnv: 'production', emailExists: false, anyAdmin: true })).toMatchObject({ action: 'skip' });
  });

  it('en production, refuse un mot de passe faible ou celui de démo', () => {
    const base = { nodeEnv: 'production', email: 'ops@example.org', emailExists: false, anyAdmin: false };
    expect(() => planSeedAdmin({ ...base, password: DEV_SEED_ADMIN_PASSWORD })).toThrow(/too weak/);
    expect(() => planSeedAdmin({ ...base, password: 'Court1aaa' })).toThrow(/too weak/);
    expect(() => planSeedAdmin({ ...base, password: 'tout-en-minuscules-123' })).toThrow(/too weak/);
    expect(planSeedAdmin({ ...base, password: strong })).toEqual({ action: 'create', email: 'ops@example.org', password: strong });
  });

  it('ne recrée pas un admin existant (seed rejoué à chaque déploiement)', () => {
    expect(
      planSeedAdmin({ nodeEnv: 'production', email: 'ops@example.org', password: strong, emailExists: true, anyAdmin: true }),
    ).toMatchObject({ action: 'skip' });
  });
});

describe('tâches planifiées', () => {
  afterEach(async () => {
    await stopSchedulers();
    vi.useRealTimers();
  });

  it('tirent le premier passage dans la fenêtre de démarrage', () => {
    expect(startupDelayMs(() => 0)).toBe(STARTUP_DELAY_MIN_MS);
    expect(startupDelayMs(() => 1)).toBe(STARTUP_DELAY_MAX_MS);
  });

  it('passent une fois peu après le démarrage, sans attendre un intervalle complet', async () => {
    vi.useFakeTimers();
    const tick = vi.fn(async () => undefined);
    scheduleJob('test.daily', DAY, tick, { runAtStart: true, startDelayMs: 1_000 });
    await vi.advanceTimersByTimeAsync(999);
    expect(tick).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(tick).toHaveBeenCalledTimes(1);
  });

  it('sans passage au démarrage, attendent l’intervalle (versements)', async () => {
    vi.useFakeTimers();
    const tick = vi.fn(async () => undefined);
    scheduleJob('test.payouts', 10_000, tick, { runAtStart: false });
    await vi.advanceTimersByTimeAsync(9_999);
    expect(tick).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(tick).toHaveBeenCalledTimes(1);
  });

  it('ne lancent jamais deux passages d’une même tâche en même temps', async () => {
    vi.useFakeTimers();
    let release!: () => void;
    const tick = vi.fn(() => new Promise<void>((resolve) => (release = resolve)));
    scheduleJob('test.slow', 1_000, tick, { runAtStart: false });
    await vi.advanceTimersByTimeAsync(3_000);
    expect(tick).toHaveBeenCalledTimes(1);
    release();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(tick).toHaveBeenCalledTimes(2);
    release();
  });

  it('à l’arrêt, attendent le passage en cours et n’en lancent plus', async () => {
    vi.useFakeTimers();
    let finished = false;
    let release!: () => void;
    const tick = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = () => {
            finished = true;
            resolve();
          };
        }),
    );
    scheduleJob('test.stop', 1_000, tick, { runAtStart: false });
    await vi.advanceTimersByTimeAsync(1_000);
    const stopping = stopSchedulers();
    let stopped = false;
    void stopping.then(() => (stopped = true));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(stopped).toBe(false);
    release();
    await stopping;
    expect(finished).toBe(true);
    expect(tick).toHaveBeenCalledTimes(1);
  });

  it('journalisent l’échec d’un passage sans arrêter la tâche', async () => {
    vi.useFakeTimers();
    const tick = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue(undefined);
    scheduleJob('test.failing', 1_000, tick, { runAtStart: false });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(tick).toHaveBeenCalledTimes(2);
  });
});

describe('flux SSE à l’arrêt', () => {
  it('ferme les flux encore ouverts, pas ceux déjà retirés', () => {
    const a = { end: vi.fn() };
    const b = { end: vi.fn() };
    trackStream(a);
    const untrackB = trackStream(b);
    untrackB();
    expect(closeStreams()).toBe(1);
    expect(a.end).toHaveBeenCalledTimes(1);
    expect(b.end).not.toHaveBeenCalled();
    expect(closeStreams()).toBe(0);
  });

  it('un flux SSE réel est terminé par closeStreams', async () => {
    const res = await new Promise<{ status: number; ended: boolean }>((resolve, reject) => {
      const req = api()
        .get('/api/concierges/availability/stream')
        .buffer(false)
        .parse((response, cb) => {
          response.on('data', () => {
            // premier évènement reçu : le serveur ferme les flux comme à l'arrêt
            closeStreams();
          });
          response.on('end', () => cb(null, null));
        });
      req.then((r) => resolve({ status: r.status, ended: true }), reject);
    });
    expect(res).toEqual({ status: 200, ended: true });
  });
});

describe('mise en demeure seulement si l’email est parti', () => {
  beforeAll(async () => {
    await pinCommissionRate(0.15, 0);
  });
  afterEach(() => failingEmailRecipients.clear());

  /** Cycliste avec un dépassement dû sur un site neuf (cf. recovery-sanctions.test.ts). */
  async function overstayDue() {
    const site = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const r = await api()
      .post('/api/reservations')
      .set(auth(cyclist.token))
      .send({ concierge_id: site.concierge.id, ...window(470, 10, 2) });
    const id = r.body.id as string;
    await api().post(`/api/payments/${id}/confirm`).set(auth(cyclist.token));
    const code = await api().get(`/api/validation/reservation/${id}`).set(auth(cyclist.token));
    await api().post('/api/validation/check-in/pin').set(auth(site.owner.token)).send({ pin_code: code.body.pin_code });
    const end = Date.now() - 2.5 * HOUR;
    await prisma.reservation.update({ where: { id }, data: { startDate: new Date(end - 2 * HOUR), endDate: new Date(end) } });
    await api().post('/api/validation/check-out').set(auth(site.owner.token)).send({ reservation_id: id });
    return { cyclist, id };
  }

  it('dépassement : la relance de J+10 non envoyée est rendue, puis refaite au passage suivant', async () => {
    const b = await overstayDue();
    await prisma.reservation.update({
      where: { id: b.id },
      data: { overstayDueAt: new Date(Date.now() - 11 * DAY), overstayReminders: 1 },
    });
    failingEmailRecipients.add(b.cyclist.email);
    await sendOverstayReminders();
    let r = await prisma.reservation.findUniqueOrThrow({ where: { id: b.id } });
    expect(r.overstayReminders).toBe(1);
    expect(r.overstayFormalNoticeAt).toBeNull();

    failingEmailRecipients.clear();
    const before = sentEmails.length;
    await sendOverstayReminders();
    r = await prisma.reservation.findUniqueOrThrow({ where: { id: b.id } });
    expect(r.overstayReminders).toBe(2);
    expect(r.overstayFormalNoticeAt).toBeInstanceOf(Date);
    expect(sentEmails.slice(before).some((m) => m.to === b.cyclist.email && m.subject.startsWith('Mise en demeure'))).toBe(true);
  });

  it('pénalité : pas de mise en demeure (ni blocage, ni audit) si l’email échoue', async () => {
    const site = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const r = await api()
      .post('/api/reservations')
      .set(auth(cyclist.token))
      .send({ concierge_id: site.concierge.id, ...window(471, 10, 2) });
    await api().post(`/api/payments/${r.body.id}/confirm`).set(auth(cyclist.token));
    await api().post(`/api/reservations/${r.body.id}/owner-cancel`).set(auth(site.owner.token)).send({ reason: 'Fermeture' });
    const p = await prisma.hostPenalty.findUniqueOrThrow({ where: { reservationId: r.body.id } });
    await prisma.hostPenalty.update({
      where: { id: p.id },
      data: { invoicedAt: new Date(Date.now() - 31 * DAY), dueAt: new Date(Date.now() - DAY) },
    });

    failingEmailRecipients.add(site.owner.email);
    await runPenaltyRecovery();
    expect((await prisma.hostPenalty.findUniqueOrThrow({ where: { id: p.id } })).formalNoticeAt).toBeNull();
    expect(await prisma.auditLog.count({ where: { action: 'penalty.formal_notice', targetId: p.id } })).toBe(0);
    const blocked = await api()
      .post('/api/concierges')
      .set(auth(site.owner.token))
      .send({ name: `E-${Date.now()}`, address: '1 rue E', city: 'Lyon', postal_code: '69001', hourly_rate: 2, daily_rate: 15, capacity: 3 });
    expect(blocked.status).toBe(201);

    failingEmailRecipients.clear();
    await runPenaltyRecovery();
    expect((await prisma.hostPenalty.findUniqueOrThrow({ where: { id: p.id } })).formalNoticeAt).toBeInstanceOf(Date);
    expect(await prisma.auditLog.count({ where: { action: 'penalty.formal_notice', targetId: p.id } })).toBe(1);
  });
});
