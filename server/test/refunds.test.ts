import { describe, it, expect, afterAll } from 'vitest';
import { api, signup, auth, createApprovedConcierge, window, pinCommissionRate } from './helpers.js';

async function bookAndPay(conciergeId: string, cyclistToken: string, w: { start_date: string; end_date: string }) {
  const created = await api().post('/api/reservations').set(auth(cyclistToken)).send({ concierge_id: conciergeId, ...w });
  await api().post(`/api/payments/${created.body.id}/confirm`).set(auth(cyclistToken));
  return created.body.id;
}

describe('commission versioning & fixed fee', () => {
  // This file deliberately changes global platform state: put it back afterwards.
  afterAll(async () => {
    await pinCommissionRate();
  });

  it('creates a new active version and applies rate + fixed fee to new commissions', async () => {
    const { concierge, owner, admin } = await createApprovedConcierge(2);

    const version = await api()
      .post('/api/commission-settings')
      .set(auth(admin.token))
      .send({ commission_rate: 0.2, fixed_fee: 1, description: 'v-test' });
    expect(version.status).toBe(201);
    expect(version.body.is_active).toBe(true);

    const active = await api().get('/api/commission-settings');
    expect(active.body.commission_rate).toBe(0.2);
    expect(active.body.fixed_fee).toBe(1);

    const history = await api().get('/api/commission-settings/history').set(auth(admin.token));
    expect(history.body.length).toBeGreaterThanOrEqual(1);
    expect(history.body.filter((v: any) => v.is_active)).toHaveLength(1);

    const cyclist = await signup('cyclist');
    const reservationId = await bookAndPay(concierge.id, cyclist.token, window(10)); // total 4€
    const commissions = await api().get('/api/commissions/mine').query({ limit: 100 }).set(auth(owner.token));
    const c = commissions.body.commissions.find((x: any) => x.reservation_id === reservationId);
    expect(c.commission_amount).toBeCloseTo(1.8, 5); // 4 * 0.2 + 1
    expect(c.owner_payout_amount).toBeCloseTo(2.2, 5);
    expect(c.fixed_fee).toBe(1);
  });
});

describe('refunds', () => {
  it('lets an admin refund a paid reservation and reverses the commission', async () => {
    const { concierge, owner, admin } = await createApprovedConcierge(2);
    const cyclist = await signup('cyclist');
    const w = window(11);
    const reservationId = await bookAndPay(concierge.id, cyclist.token, w);

    const refund = await api()
      .post(`/api/payments/${reservationId}/refund`)
      .set(auth(admin.token))
      .send({ reason: 'Remboursement de test' });
    expect(refund.status).toBe(200);
    expect(refund.body.payment_status).toBe('refunded');
    expect(refund.body.status).toBe('cancelled');

    const commissions = await api().get('/api/commissions/mine').query({ limit: 100 }).set(auth(owner.token));
    const c = commissions.body.commissions.find((x: any) => x.reservation_id === reservationId);
    expect(c.status).toBe('refunded');

    // slot is freed again
    const avail = await api().get(`/api/concierges/${concierge.id}/availability`).query({
      start: w.start_date,
      end: w.end_date,
    });
    expect(avail.body.available).toBe(2);
  });

  it('rejects refunds from non-admins (403) and refunds of unpaid reservations (400)', async () => {
    const { concierge } = await createApprovedConcierge(2);
    const cyclist = await signup('cyclist');
    const created = await api()
      .post('/api/reservations')
      .set(auth(cyclist.token))
      .send({ concierge_id: concierge.id, ...window(12) });

    const byCyclist = await api()
      .post(`/api/payments/${created.body.id}/refund`)
      .set(auth(cyclist.token))
      .send({ reason: 'Remboursement de test' });
    expect(byCyclist.status).toBe(403);

    const admin = await signup('admin', { adminCode: process.env.ADMIN_SIGNUP_CODE || 'SECRET-ADMIN-CODE' });
    const unpaid = await api()
      .post(`/api/payments/${created.body.id}/refund`)
      .set(auth(admin.token))
      .send({ reason: 'Remboursement de test' });
    expect(unpaid.status).toBe(400);
  });
});
