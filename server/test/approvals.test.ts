import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { api, auth, signup, ADMIN_CODE } from './helpers.js';
import { onApprovalChanged, type ApprovalEvent } from '../src/events.js';
import { issueStreamTicket, consumeStreamTicket } from '../src/auth/streamTickets.js';

async function createConcierge(ownerToken: string) {
  const res = await api()
    .post('/api/concierges')
    .set(auth(ownerToken))
    .send({
      name: `C-${randomUUID().slice(0, 8)}`,
      address: '1 rue Test',
      city: 'Lyon',
      postal_code: '69001',
      hourly_rate: 2,
      daily_rate: 15,
      capacity: 2,
    });
  return res.body;
}

describe('concierge activation', () => {
  it('takes a concierge off the public listing and puts it back', async () => {
    const owner = await signup('owner');
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    const c = await createConcierge(owner.token);
    await api().post(`/api/concierges/${c.id}/approve`).set(auth(admin.token));

    const visible = async () => {
      const list = await api().get('/api/concierges');
      return list.body.some((x: { id: string }) => x.id === c.id);
    };
    expect(await visible()).toBe(true);

    // Sans prise en compte de `is_active`, cet appel répondait 200 sans rien changer.
    const off = await api()
      .patch(`/api/concierges/${c.id}`)
      .set(auth(owner.token))
      .send({ is_active: false });
    expect(off.status).toBe(200);
    expect(off.body.is_active).toBe(false);
    expect(await visible()).toBe(false);

    const on = await api()
      .patch(`/api/concierges/${c.id}`)
      .set(auth(owner.token))
      .send({ is_active: true });
    expect(on.body.is_active).toBe(true);
    expect(await visible()).toBe(true);
  });

  it('records the deactivation in the audit log', async () => {
    const owner = await signup('owner');
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    const c = await createConcierge(owner.token);
    await api().patch(`/api/concierges/${c.id}`).set(auth(owner.token)).send({ is_active: false });

    const res = await api()
      .get('/api/admin/audit-logs')
      .query({ action: 'concierge.deactivate' })
      .set(auth(admin.token));
    expect(res.status).toBe(200);
    expect(res.body.logs.some((e: { target_id: string }) => e.target_id === c.id)).toBe(true);
  });
});

describe('concierge resubmission', () => {
  it('puts a rejected concierge back in the admin queue, and says so on the bus', async () => {
    const owner = await signup('owner');
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    const c = await createConcierge(owner.token);
    await api()
      .post(`/api/concierges/${c.id}/reject`)
      .set(auth(admin.token))
      .send({ reason: 'Photos illisibles' });

    const events: ApprovalEvent[] = [];
    const off = onApprovalChanged((e) => events.push(e));
    try {
      const res = await api().post(`/api/concierges/${c.id}/resubmit`).set(auth(owner.token));
      expect(res.status).toBe(200);
      expect(res.body.approval_status).toBe('pending');
      // Le motif de refus ne doit pas survivre à la nouvelle soumission.
      expect(res.body.rejection_reason).toBeNull();
      expect(events.some((e) => e.concierge_id === c.id && e.approval_status === 'pending')).toBe(true);
    } finally {
      off();
    }
  });

  it('refuses to resubmit anything that was not rejected', async () => {
    const owner = await signup('owner');
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    const c = await createConcierge(owner.token);

    // En attente : rien à resoumettre.
    expect((await api().post(`/api/concierges/${c.id}/resubmit`).set(auth(owner.token))).status).toBe(409);

    await api().post(`/api/concierges/${c.id}/approve`).set(auth(admin.token));
    expect((await api().post(`/api/concierges/${c.id}/resubmit`).set(auth(owner.token))).status).toBe(409);
  });

  it('denies resubmission to someone who does not own the concierge', async () => {
    const owner = await signup('owner');
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    const stranger = await signup('owner');
    const c = await createConcierge(owner.token);
    await api().post(`/api/concierges/${c.id}/reject`).set(auth(admin.token)).send({ reason: 'Dossier non conforme' });

    const res = await api().post(`/api/concierges/${c.id}/resubmit`).set(auth(stranger.token));
    expect(res.status).toBe(403);
  });
});

describe('concierge approval events (SSE bus)', () => {
  it('emits pending → approved → rejected as the status changes', async () => {
    const owner = await signup('owner');
    const admin = await signup('admin', { adminCode: ADMIN_CODE });

    const events: ApprovalEvent[] = [];
    const off = onApprovalChanged((e) => events.push(e));
    try {
      const c = await createConcierge(owner.token);
      await api().post(`/api/concierges/${c.id}/approve`).set(auth(admin.token));
      const c2 = await createConcierge(owner.token);
      await api().post(`/api/concierges/${c2.id}/reject`).set(auth(admin.token)).send({ reason: 'Dossier incomplet' });

      const mine = events.filter((e) => e.concierge_id === c.id || e.concierge_id === c2.id);
      // c: pending (create) then approved; c2: pending then rejected.
      expect(mine.filter((e) => e.concierge_id === c.id).map((e) => e.approval_status)).toEqual([
        'pending',
        'approved',
      ]);
      expect(mine.filter((e) => e.concierge_id === c2.id).map((e) => e.approval_status)).toEqual([
        'pending',
        'rejected',
      ]);
      // Every event carries the owner id (used to filter the owner's stream).
      expect(mine.every((e) => e.owner_id === owner.userId)).toBe(true);
    } finally {
      off();
    }
  });

  it('the approvals stream rejects a missing/invalid ticket', async () => {
    const noTicket = await api().get('/api/concierges/approvals/stream');
    expect(noTicket.status).toBe(401);
    const badTicket = await api().get('/api/concierges/approvals/stream?ticket=nope');
    expect(badTicket.status).toBe(401);
  });
});

describe('I1 — SSE connection tickets (no JWT in the stream URL)', () => {
  it('requires authentication to obtain a ticket', async () => {
    const res = await api().post('/api/concierges/approvals/ticket');
    expect(res.status).toBe(401);
  });

  it('issues an opaque ticket to an authenticated caller', async () => {
    const owner = await signup('owner');
    const res = await api().post('/api/concierges/approvals/ticket').set(auth(owner.token));
    expect(res.status).toBe(200);
    expect(typeof res.body.ticket).toBe('string');
    expect(res.body.ticket.length).toBeGreaterThan(16);
    // The ticket is opaque — it must NOT be the access token itself.
    expect(res.body.ticket).not.toBe(owner.token);
  });

  it('a ticket is single-use and bound to its viewer', async () => {
    const ticket = await issueStreamTicket({ id: 'user-1', role: 'admin' });
    const first = await consumeStreamTicket(ticket);
    expect(first).toEqual({ id: 'user-1', role: 'admin' });
    // Second use fails — the ticket was consumed.
    expect(await consumeStreamTicket(ticket)).toBeNull();
  });

  it('rejects an unknown ticket', async () => {
    expect(await consumeStreamTicket('does-not-exist')).toBeNull();
    expect(await consumeStreamTicket('')).toBeNull();
  });
});
