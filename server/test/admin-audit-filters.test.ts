import { describe, it, expect } from 'vitest';
import { api, signup, auth, createApprovedConcierge, ADMIN_CODE, TEST_PASSWORD } from './helpers.js';

const logs = async (token: string, qs: Record<string, string | number> = {}) => {
  const res = await api().get('/api/admin/audit-logs').query(qs).set(auth(token));
  expect(res.status).toBe(200);
  return res.body;
};

describe('admin audit log — filters, actor role and export', () => {
  it('filters by target type, which the route ignored entirely', async () => {
    const { admin } = await createApprovedConcierge(2);

    const all = await logs(admin.token, { limit: 5 });
    const users = await logs(admin.token, { target_type: 'user', limit: 50 });

    expect(all.total).toBeGreaterThan(users.total);
    expect(users.total).toBeGreaterThan(0);
    expect(users.logs.every((l: { target_type: string }) => l.target_type === 'user')).toBe(true);
  });

  it('narrows the journal to a date range', async () => {
    const admin = await signup('admin', { adminCode: ADMIN_CODE });

    const all = await logs(admin.token, { limit: 1 });
    const future = await logs(admin.token, { from: '2099-01-01T00:00:00.000Z', limit: 1 });
    const past = await logs(admin.token, { to: '2000-01-01T00:00:00.000Z', limit: 1 });

    // La page n'offrait aucun filtre de période : au-delà de quelques milliers
    // d'entrées, retrouver ce qui s'est passé un jour donné était hors de portée.
    expect(all.total).toBeGreaterThan(0);
    expect(future.total).toBe(0);
    expect(past.total).toBe(0);
  });

  it("exposes the actor's role, so an owner action is not read as an admin one", async () => {
    const { admin } = await createApprovedConcierge(2);

    const created = await logs(admin.token, { action: 'concierge.create', limit: 1 });
    expect(created.logs).toHaveLength(1);
    // `concierge.create` n'est jamais écrit par un administrateur : la page
    // libellait pourtant la colonne « Administrateur ».
    expect(created.logs[0].actor_role).toBe('owner');

    const approved = await logs(admin.token, { action: 'concierge.approve', limit: 1 });
    expect(approved.logs[0].actor_role).toBe('admin');
  });

  it('records the client IP on security events', async () => {
    const account = await signup('cyclist');
    await api().post('/api/auth/login').send({ email: account.email, password: 'Mauvais1234' });
    const admin = await signup('admin', { adminCode: ADMIN_CODE });

    const failures = await logs(admin.token, { action: 'auth.login_failed', limit: 1 });
    expect(failures.total).toBeGreaterThan(0);
    // L'IP était enregistrée depuis toujours et n'apparaissait sur aucun écran.
    expect(failures.logs[0].ip).toBeTruthy();
  });

  it('pages through the journal', async () => {
    const admin = await signup('admin', { adminCode: ADMIN_CODE });

    const first = await logs(admin.token, { limit: 5, offset: 0 });
    expect(first.total).toBeGreaterThan(5);
    const second = await logs(admin.token, { limit: 5, offset: 5 });

    const firstIds = new Set(first.logs.map((l: { id: string }) => l.id));
    expect(second.logs.every((l: { id: string }) => !firstIds.has(l.id))).toBe(true);
    expect(second.offset).toBe(5);
  });

  it('announces the export ceiling so a truncated CSV is never silent', async () => {
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    const body = await logs(admin.token, { limit: 1 });
    // La page compare ce plafond au total filtré pour prévenir l'auditeur.
    expect(body.export_limit).toBeGreaterThan(0);

    const csv = await api().get('/api/admin/audit-logs/export.csv').set(auth(admin.token));
    const rows = csv.text.trim().split('\r\n').length - 1;
    expect(rows).toBeLessThanOrEqual(body.export_limit);
  });

  it('exports the filtered journal as CSV', async () => {
    const account = await signup('cyclist');
    await api().post('/api/auth/login').send({ email: account.email, password: TEST_PASSWORD });
    const admin = await signup('admin', { adminCode: ADMIN_CODE });

    const res = await api()
      .get('/api/admin/audit-logs/export.csv')
      .query({ action: 'auth.login' })
      .set(auth(admin.token));

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    const [header, ...rows] = res.text.trim().split('\r\n');
    expect(header).toContain('Adresse IP');
    expect(rows.length).toBeGreaterThan(0);
    // Colonnes : Date, Acteur (email), Acteur (nom), Action, …
    expect(rows.every((r) => r.split(',')[3] === 'auth.login')).toBe(true);
  });

  it('refuses the journal and its export to non-admins', async () => {
    const owner = await signup('owner');
    const list = await api().get('/api/admin/audit-logs').set(auth(owner.token));
    const csv = await api().get('/api/admin/audit-logs/export.csv').set(auth(owner.token));
    expect(list.status).toBe(403);
    expect(csv.status).toBe(403);
  });
});
