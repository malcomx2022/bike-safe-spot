import { describe, it, expect } from 'vitest';
import { api, auth, signup, ADMIN_CODE } from './helpers.js';

async function adminToken() {
  const admin = await signup('admin', { adminCode: ADMIN_CODE });
  return admin.token;
}

async function listAudit(token: string, query = '') {
  const res = await api().get(`/api/admin/audit-logs${query}`).set(auth(token));
  return res;
}

describe('admin audit log', () => {
  it('records concierge approval and rejection with the acting admin', async () => {
    const token = await adminToken();
    const owner = await signup('owner');
    const mk = (name: string) =>
      api()
        .post('/api/concierges')
        .set(auth(owner.token))
        .send({ name, address: '1 rue Audit', city: 'Lyon', postal_code: '69001', hourly_rate: 2, daily_rate: 15, capacity: 3 });

    const a = await mk(`Approve-${Date.now()}`);
    const r = await mk(`Reject-${Date.now()}`);
    await api().post(`/api/concierges/${a.body.id}/approve`).set(auth(token));
    await api().post(`/api/concierges/${r.body.id}/reject`).set(auth(token)).send({ reason: 'Adresse incomplète' });

    const approve = await listAudit(token, '?action=concierge.approve');
    expect(approve.status).toBe(200);
    const approveEntry = approve.body.logs.find((l: any) => l.target_id === a.body.id);
    expect(approveEntry).toBeTruthy();
    expect(approveEntry.actor_email).toBeTruthy();
    expect(approveEntry.target_type).toBe('concierge');

    const reject = await listAudit(token, '?action=concierge.reject');
    const rejectEntry = reject.body.logs.find((l: any) => l.target_id === r.body.id);
    expect(rejectEntry).toBeTruthy();
    expect(rejectEntry.metadata.reason).toBe('Adresse incomplète');
  });

  it('records a role change with from/to', async () => {
    const token = await adminToken();
    const victim = await signup('cyclist');
    await api().patch(`/api/admin/users/${victim.userId}/role`).set(auth(token)).send({ role: 'owner' });

    const res = await listAudit(token, '?action=user.role_change');
    const entry = res.body.logs.find((l: any) => l.target_id === victim.userId);
    expect(entry).toBeTruthy();
    expect(entry.metadata.from).toBe('cyclist');
    expect(entry.metadata.to).toBe('owner');
  });

  it('records a payout run', async () => {
    const token = await adminToken();
    // Count grows monotonically; other suites run payouts concurrently, so assert >=.
    const before = (await listAudit(token, '?action=payout.run')).body.total;
    const run = await api().post('/api/payouts/run').set(auth(token)).send({});
    expect(run.status).toBe(201);
    const after = await listAudit(token, '?action=payout.run');
    expect(after.body.total).toBeGreaterThanOrEqual(before + 1);
    expect(after.body.logs.every((l: any) => l.action === 'payout.run')).toBe(true);
  });

  it('is admin-only and supports filtering + pagination', async () => {
    const token = await adminToken();
    const cyclist = await signup('cyclist');
    expect((await listAudit(cyclist.token)).status).toBe(403);
    expect((await api().get('/api/admin/audit-logs')).status).toBe(401);

    const filtered = await listAudit(token, '?target_type=user&limit=5');
    expect(filtered.status).toBe(200);
    expect(filtered.body.limit).toBe(5);
    expect(filtered.body.logs.every((l: any) => l.target_type === 'user')).toBe(true);
  });

  it('records owner concierge create / update / delete with the owner as actor', async () => {
    const token = await adminToken();
    const owner = await signup('owner');
    const created = await api()
      .post('/api/concierges')
      .set(auth(owner.token))
      .send({ name: `Own-${Date.now()}`, address: '1 rue O', city: 'Lyon', postal_code: '69001', hourly_rate: 2, daily_rate: 15, capacity: 4 });
    const cid = created.body.id;
    await api().patch(`/api/concierges/${cid}`).set(auth(owner.token)).send({ daily_rate: 20 });
    await api().delete(`/api/concierges/${cid}`).set(auth(owner.token));

    const logs = (await listAudit(token, '?target_type=concierge&limit=500')).body.logs as any[];
    const forThis = logs.filter((l) => l.target_id === cid);
    const actions = forThis.map((l) => l.action);
    expect(actions).toContain('concierge.create');
    expect(actions).toContain('concierge.update');
    expect(actions).toContain('concierge.delete');
    // The owner (not the admin) is recorded as the actor.
    const createEntry = forThis.find((l) => l.action === 'concierge.create');
    expect(createEntry.actor_email).toBe(owner.email);
  });

  it('records capacity blocks (create/delete)', async () => {
    const token = await adminToken();
    const owner = await signup('owner');
    const created = await api()
      .post('/api/concierges')
      .set(auth(owner.token))
      .send({ name: `Blk-${Date.now()}`, address: '1 rue B', city: 'Lyon', postal_code: '69001', hourly_rate: 2, daily_rate: 15, capacity: 4 });
    const cid = created.body.id;
    const block = await api()
      .post(`/api/concierges/${cid}/blocks`)
      .set(auth(owner.token))
      .send({ start_date: '2031-01-01T10:00:00.000Z', end_date: '2031-01-02T10:00:00.000Z', spots: 1 });
    await api().delete(`/api/concierges/${cid}/blocks/${block.body.id}`).set(auth(owner.token));

    const logs = (await listAudit(token, '?target_type=block&limit=500')).body.logs as any[];
    const forBlock = logs.filter((l) => l.target_id === block.body.id).map((l) => l.action);
    expect(forBlock).toContain('block.create');
    expect(forBlock).toContain('block.delete');
  });
});
