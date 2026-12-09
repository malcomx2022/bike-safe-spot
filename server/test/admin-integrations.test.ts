import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { prisma } from '../src/prisma.js';
import { env } from '../src/env.js';
import { failingEmailRecipients, sentEmails } from '../src/email.js';
import { describeInterval } from '../src/integrations.js';
import { api, auth, signup, ADMIN_CODE, type Account } from './helpers.js';

// Page « Intégrations » (phase 1) : état des services, tests sans effet de bord, liste « prêt
// pour la mise en ligne ». Réservée à l'admin, sans jamais renvoyer la valeur d'un secret.

let admin: Account;
let cyclist: Account;

beforeAll(async () => {
  admin = await signup('admin', { adminCode: ADMIN_CODE });
  cyclist = await signup('cyclist');
});

afterEach(() => failingEmailRecipients.clear());

describe('GET /api/admin/integrations', () => {
  it('est réservé à l’admin', async () => {
    expect((await api().get('/api/admin/integrations').set(auth(cyclist.token))).status).toBe(403);
    expect((await api().get('/api/admin/integrations')).status).toBe(401);
  });

  it('décrit chaque service et ce qui manque pour la production', async () => {
    const res = await api().get('/api/admin/integrations').set(auth(admin.token));
    expect(res.status).toBe(200);
    expect(res.body.environment).toBe('test');
    expect(res.body.services.map((s: { id: string }) => s.id)).toEqual([
      'database', 'stripe', 'email', 'push', 'storage', 'redis', 'tracing', 'jobs',
    ]);
    // Sans clé Stripe (tests) : paiements simulés, pas de test possible, et la mise en ligne bloquée.
    const stripe = res.body.services.find((s: { id: string }) => s.id === 'stripe');
    expect(stripe).toMatchObject({ status: 'mock', testable: false });
    const payments = res.body.readiness.find((r: { id: string }) => r.id === 'payments');
    expect(payments).toMatchObject({ required: true, ok: false });
    expect(res.body.readiness.every((r: { hint: string }) => r.hint.length > 0)).toBe(true);
  });

  it('ne renvoie aucune valeur de secret', async () => {
    const body = JSON.stringify((await api().get('/api/admin/integrations').set(auth(admin.token))).body);
    for (const secret of [env.jwtAccessSecret, env.jwtRefreshSecret, env.databaseUrl, env.adminSignupCode]) {
      if (secret) expect(body).not.toContain(secret);
    }
  });
});

describe('POST /api/admin/integrations/:id/test', () => {
  it('est réservé à l’admin', async () => {
    const res = await api().post('/api/admin/integrations/database/test').set(auth(cyclist.token));
    expect(res.status).toBe(403);
  });

  it('teste la base et trace le test au journal', async () => {
    const res = await api().post('/api/admin/integrations/database/test').set(auth(admin.token));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true });
    expect(typeof res.body.duration_ms).toBe('number');
    const trace = await prisma.auditLog.findFirst({
      where: { action: 'integration.test', actorId: admin.userId, targetId: 'database' },
    });
    expect(trace?.metadata).toEqual({ ok: true });
  });

  it('envoie l’email de test à l’admin lui-même', async () => {
    const before = sentEmails.length;
    const res = await api().post('/api/admin/integrations/email/test').set(auth(admin.token));
    expect(res.body.ok).toBe(true);
    const sent = sentEmails.slice(before);
    expect(sent.map((e) => e.to)).toEqual([admin.email]);
  });

  it('dit quand le fournisseur refuse l’email, sans erreur de l’API', async () => {
    failingEmailRecipients.add(admin.email);
    const res = await api().post('/api/admin/integrations/email/test').set(auth(admin.token));
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(false);
  });

  it('vérifie le stockage des images et des preuves', async () => {
    const res = await api().post('/api/admin/integrations/storage/test').set(auth(admin.token));
    expect(res.body).toMatchObject({ ok: true });
  });

  it('refuse un service sans test ou inconnu', async () => {
    for (const id of ['stripe', 'tracing', 'jobs']) {
      expect((await api().post(`/api/admin/integrations/${id}/test`).set(auth(admin.token))).status).toBe(409);
    }
    expect((await api().post('/api/admin/integrations/ftp/test').set(auth(admin.token))).status).toBe(404);
  });
});

describe('describeInterval', () => {
  it('rend une fréquence lisible', () => {
    expect(describeInterval(0)).toBe('coupée');
    expect(describeInterval(60_000)).toBe('toutes les minutes');
    expect(describeInterval(30_000)).toBe('toutes les 30 s');
    expect(describeInterval(15 * 60_000)).toBe('toutes les 15 min');
    expect(describeInterval(3_600_000)).toBe('toutes les heures');
    expect(describeInterval(90 * 60_000)).toBe('toutes les 1,5 h');
    expect(describeInterval(86_400_000)).toBe('tous les jours');
    expect(describeInterval(7 * 86_400_000)).toBe('tous les 7 jours');
  });
});
