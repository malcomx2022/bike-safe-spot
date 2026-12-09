import { describe, it, expect, afterEach } from 'vitest';
import { prisma } from '../src/prisma.js';
import { api, signup, auth, ADMIN_CODE, createApprovedConcierge, window } from './helpers.js';

const adminAccount = () => signup('admin', { adminCode: ADMIN_CODE });

// Réglages globaux et fichiers de test séquentiels sur une base partagée : chaque cas
// repart des valeurs par défaut pour ne rien imposer aux fichiers suivants.
afterEach(async () => {
  await prisma.platformSetting.deleteMany();
});

describe('GET /api/config', () => {
  it('sert les valeurs par défaut, sans authentification ni autre clé', async () => {
    const res = await api().get('/api/config');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      passes_enabled: true,
      hourly_enabled: true,
      suggested_monthly_rate: 24.9,
      suggested_daily_rate: 6,
      employer_per_employee_price: 3,
      employer_min_employees: 50,
      // Barème public de la pénalité de l'hôte qui annule : il lui est annoncé avant.
      host_cancel_penalty_rate: 0.15,
      host_cancel_penalty_min: 10,
      host_cancel_penalty_max: 50,
      // Lot AK (D7) : médiateur de la consommation, vide tant que l'admin ne l'a pas réglé.
      mediator_name: '',
      mediator_url: '',
      mediator_address: '',
      // Lot AL (P2B) : une hausse du barème est annoncée 15 jours avant ; aucune ici.
      host_cancel_penalty_scheduled: null,
    });
  });
});

describe('PATCH /api/config', () => {
  it('exige un admin', async () => {
    expect((await api().patch('/api/config').send({ hourly_enabled: false })).status).toBe(401);

    const cyclist = await signup('cyclist');
    const res = await api().patch('/api/config').set(auth(cyclist.token)).send({ hourly_enabled: false });
    expect(res.status).toBe(403);
    expect((await api().get('/api/config')).body.hourly_enabled).toBe(true);
  });

  it('refuse une valeur hors bornes, une clé inconnue et un corps vide', async () => {
    const admin = await adminAccount();
    for (const body of [{ suggested_monthly_rate: -1 }, { hourly_enabled: 'non' }, { stripe_key: 'x' }, {}]) {
      const res = await api().patch('/api/config').set(auth(admin.token)).send(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
  });

  it('enregistre le changement et trace l’ancienne et la nouvelle valeur', async () => {
    const admin = await adminAccount();
    const res = await api()
      .patch('/api/config')
      .set(auth(admin.token))
      .send({ suggested_monthly_rate: 29.9, passes_enabled: false });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ suggested_monthly_rate: 29.9, passes_enabled: false, hourly_enabled: true });
    expect((await api().get('/api/config')).body.suggested_monthly_rate).toBe(29.9);

    const logs = await api()
      .get('/api/admin/audit-logs')
      .query({ action: 'settings.update' })
      .set(auth(admin.token));
    const entry = logs.body.logs.find(
      (l: { metadata: { to?: Record<string, unknown> } }) => l.metadata.to?.suggested_monthly_rate === 29.9,
    );
    expect(entry.metadata).toEqual({
      from: { suggested_monthly_rate: 24.9, passes_enabled: true },
      to: { suggested_monthly_rate: 29.9, passes_enabled: false },
    });
  });
});

describe('flag hourly_enabled', () => {
  it('désactivé, refuse l’accès au tarif horaire mais laisse passer un pass de 30 jours', async () => {
    const { concierge } = await createApprovedConcierge(3);
    const cyclist = await signup('cyclist');
    const admin = await adminAccount();
    await api().patch('/api/config').set(auth(admin.token)).send({ hourly_enabled: false });

    const short = await api()
      .post('/api/reservations')
      .set(auth(cyclist.token))
      .send({ concierge_id: concierge.id, ...window(1300, 10, 2) });
    expect(short.status).toBe(403);

    const pass = await api()
      .post('/api/reservations')
      .set(auth(cyclist.token))
      .send({ concierge_id: concierge.id, ...window(1310, 10, 30 * 24) });
    expect(pass.status).toBe(201);
  });

  it('réactivé, l’accès au tarif horaire fonctionne de nouveau', async () => {
    const { concierge } = await createApprovedConcierge(3);
    const cyclist = await signup('cyclist');
    const res = await api()
      .post('/api/reservations')
      .set(auth(cyclist.token))
      .send({ concierge_id: concierge.id, ...window(1320, 10, 2) });
    expect(res.status).toBe(201);
    expect(Number(res.body.total_amount)).toBe(4); // 2 h × 2 € : prix inchangé
  });
});
