import { describe, it, expect } from 'vitest';
import { api, auth, signup, createApprovedConcierge } from './helpers.js';

async function bookAndPay(conciergeId: string, cyclistToken: string, w: { start_date: string; end_date: string }) {
  const created = await api().post('/api/reservations').set(auth(cyclistToken)).send({ concierge_id: conciergeId, ...w });
  await api().post(`/api/payments/${created.body.id}/confirm`).set(auth(cyclistToken));
  return created.body.id;
}

function future(days: number, hours = 2) {
  const start = new Date(Date.now() + days * 86_400_000);
  const end = new Date(start.getTime() + hours * 3_600_000);
  return { start_date: start.toISOString(), end_date: end.toISOString() };
}

describe('owner stats dashboard', () => {
  it('returns scoped KPIs, monthly series and upcoming reservations', async () => {
    const { concierge, owner } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    await bookAndPay(concierge.id, cyclist.token, future(2));
    await bookAndPay(concierge.id, cyclist.token, future(3));

    const res = await api().get('/api/owner/stats').query({ months: 6 }).set(auth(owner.token));
    expect(res.status).toBe(200);
    expect(res.body.months).toBe(6);
    expect(Array.isArray(res.body.monthly)).toBe(true);
    expect(res.body.monthly).toHaveLength(6);
    for (const m of res.body.monthly) {
      expect(m).toHaveProperty('month');
      expect(m).toHaveProperty('revenue');
      expect(m).toHaveProperty('reservations');
    }

    // Two paid reservations of 4€ each (2h × 2€/h): GMV 8€, net owner = 8 − commission.
    expect(res.body.totals.reservations_total).toBeGreaterThanOrEqual(2);
    expect(res.body.totals.concierges).toBeGreaterThanOrEqual(1);
    expect(res.body.totals.gmv).toBeGreaterThanOrEqual(8);
    expect(res.body.totals.net_earned).toBeGreaterThan(0);
    expect(res.body.totals.net_earned).toBeLessThan(res.body.totals.gmv); // commission taken

    // The owner's concierge appears in the per-concierge breakdown.
    expect(res.body.per_concierge.some((c: any) => c.concierge_id === concierge.id)).toBe(true);

    // Both reservations start in the future → counted as upcoming.
    expect(res.body.upcoming_count).toBeGreaterThanOrEqual(2);
    expect(res.body.next_reservations.length).toBeGreaterThanOrEqual(1);
    expect(res.body.next_reservations[0].concierge_name).toBe(concierge.name);

    // months clamps into [1, 24].
    const clamped = await api().get('/api/owner/stats').query({ months: 999 }).set(auth(owner.token));
    expect(clamped.body.months).toBe(24);
  });

  it('is scoped to the signed-in owner (no cross-owner leakage)', async () => {
    const a = await createApprovedConcierge(3);
    const cyclist = await signup('cyclist');
    await bookAndPay(a.concierge.id, cyclist.token, future(4));

    // A different owner with no reservations sees zeros, not owner A's data.
    const otherOwner = await signup('owner');
    const res = await api().get('/api/owner/stats').set(auth(otherOwner.token));
    expect(res.status).toBe(200);
    expect(res.body.totals.reservations_total).toBe(0);
    expect(res.body.totals.gmv).toBe(0);
    expect(res.body.per_concierge).toHaveLength(0);
  });

  it('forbids cyclists', async () => {
    const cyclist = await signup('cyclist');
    const res = await api().get('/api/owner/stats').set(auth(cyclist.token));
    expect(res.status).toBe(403);
  });

  it('requires authentication', async () => {
    expect((await api().get('/api/owner/stats')).status).toBe(401);
  });
});
