import { describe, it, expect } from 'vitest';
import { api, signup, auth, createApprovedConcierge, window } from './helpers.js';

async function book(token: string, conciergeId: string, w: { start_date: string; end_date: string }) {
  const res = await api().post('/api/reservations').set(auth(token)).send({ concierge_id: conciergeId, ...w });
  return res.body;
}

describe('tiered pricing (hourly / daily / weekly / monthly)', () => {
  it('picks the largest applicable tier and falls back when a rate is missing', async () => {
    const adminAcc = await signup('admin', { adminCode: process.env.ADMIN_SIGNUP_CODE || 'SECRET-ADMIN-CODE' });
    const ownerAcc = await signup('owner');
    const created = await api()
      .post('/api/concierges')
      .set(auth(ownerAcc.token))
      .send({
        name: `Tier-${Date.now()}`, address: '1 rue Tier', city: 'Lyon', postal_code: '69001',
        hourly_rate: 2, daily_rate: 15, weekly_rate: 60, monthly_rate: 200, capacity: 10,
      });
    await api().post(`/api/concierges/${created.body.id}/approve`).set(auth(adminAcc.token));
    const cid = created.body.id;
    const cyclist = await signup('cyclist');

    // 3 hours -> hourly: 3 * 2 = 6
    expect((await book(cyclist.token, cid, window(1, 10, 3))).total_amount).toBe(6);
    // 3 days (72h) -> daily: 3 * 15 = 45
    expect((await book(cyclist.token, cid, window(10, 10, 72))).total_amount).toBe(45);
    // 10 days (240h) -> weekly: ceil(10/7)=2 * 60 = 120
    expect((await book(cyclist.token, cid, window(30, 10, 240))).total_amount).toBe(120);
    // 40 days (960h) -> monthly: ceil(40/30)=2 * 200 = 400
    expect((await book(cyclist.token, cid, window(80, 10, 960))).total_amount).toBe(400);

    // A concierge without weekly/monthly falls back to daily for a 10-day booking.
    const noWeekly = await api()
      .post('/api/concierges')
      .set(auth(ownerAcc.token))
      .send({
        name: `NoWeekly-${Date.now()}`, address: '1 rue NW', city: 'Lyon', postal_code: '69001',
        hourly_rate: 2, daily_rate: 15, capacity: 10,
      });
    await api().post(`/api/concierges/${noWeekly.body.id}/approve`).set(auth(adminAcc.token));
    expect((await book(cyclist.token, noWeekly.body.id, window(140, 10, 240))).total_amount).toBe(150);
  });
});

describe('cancellation policy', () => {
  async function payFor(cyclistToken: string, reservationId: string) {
    await api().post(`/api/payments/${reservationId}/confirm`).set(auth(cyclistToken));
  }

  it('fully refunds a paid reservation cancelled before the cutoff', async () => {
    const adminAcc = await signup('admin', { adminCode: process.env.ADMIN_SIGNUP_CODE || 'SECRET-ADMIN-CODE' });
    const ownerAcc = await signup('owner');
    const c = await api()
      .post('/api/concierges')
      .set(auth(ownerAcc.token))
      .send({
        name: `Cancel-${Date.now()}`, address: '1 rue C', city: 'Lyon', postal_code: '69001',
        hourly_rate: 2, daily_rate: 15, capacity: 5,
        cancellation_cutoff_hours: 24, cancellation_fee_rate: 0.5,
      });
    await api().post(`/api/concierges/${c.body.id}/approve`).set(auth(adminAcc.token));
    const cyclist = await signup('cyclist');

    // Starts far in the future (> cutoff) -> full refund.
    const r = await book(cyclist.token, c.body.id, window(200, 10, 2)); // 2h => 4€
    await payFor(cyclist.token, r.id);
    const cancel = await api().post(`/api/reservations/${r.id}/cancel`).set(auth(cyclist.token));
    expect(cancel.status).toBe(200);
    expect(cancel.body.status).toBe('cancelled');
    expect(cancel.body.payment_status).toBe('refunded');
    expect(cancel.body.refund_amount).toBeCloseTo(4, 5);
    expect(cancel.body.cancellation_fee).toBeCloseTo(0, 5);
  });

  it('retains the fee when cancelling within the cutoff', async () => {
    const adminAcc = await signup('admin', { adminCode: process.env.ADMIN_SIGNUP_CODE || 'SECRET-ADMIN-CODE' });
    const ownerAcc = await signup('owner');
    const c = await api()
      .post('/api/concierges')
      .set(auth(ownerAcc.token))
      .send({
        name: `CancelSoon-${Date.now()}`, address: '1 rue C', city: 'Lyon', postal_code: '69001',
        hourly_rate: 2, daily_rate: 15, capacity: 5,
        cancellation_cutoff_hours: 24, cancellation_fee_rate: 0.5,
      });
    await api().post(`/api/concierges/${c.body.id}/approve`).set(auth(adminAcc.token));
    const cyclist = await signup('cyclist');

    // Starts in ~1h (within the 24h cutoff) -> 50% fee retained. Derive `end` from
    // `start` (not a second Date.now()) so the window is exactly 2h => 4€ — otherwise
    // a sub-ms drift makes Math.ceil round 2h up to 3h.
    const startMs = Date.now() + 3_600_000;
    const start = new Date(startMs).toISOString();
    const end = new Date(startMs + 2 * 3_600_000).toISOString(); // 2h => 4€
    const r = await book(cyclist.token, c.body.id, { start_date: start, end_date: end });
    await payFor(cyclist.token, r.id);
    const cancel = await api().post(`/api/reservations/${r.id}/cancel`).set(auth(cyclist.token));
    expect(cancel.status).toBe(200);
    expect(cancel.body.refund_amount).toBeCloseTo(2, 5);
    expect(cancel.body.cancellation_fee).toBeCloseTo(2, 5);
    expect(cancel.body.payment_status).toBe('partially_refunded');
  });

  it('cancels a pending (unpaid) reservation for free', async () => {
    const { concierge } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const r = await book(cyclist.token, concierge.id, window(210, 10, 2));
    const cancel = await api().post(`/api/reservations/${r.id}/cancel`).set(auth(cyclist.token));
    expect(cancel.status).toBe(200);
    expect(cancel.body.status).toBe('cancelled');
    expect(cancel.body.refund_amount).toBe(0);
  });
});
