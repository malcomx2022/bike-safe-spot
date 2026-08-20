import { describe, it, expect } from 'vitest';
import { api, signup, auth, createApprovedConcierge, window } from './helpers.js';

async function bookAndPay(conciergeId: string, cyclistToken: string, w: { start_date: string; end_date: string }) {
  const created = await api().post('/api/reservations').set(auth(cyclistToken)).send({ concierge_id: conciergeId, ...w });
  await api().post(`/api/payments/${created.body.id}/confirm`).set(auth(cyclistToken));
  return created.body.id;
}

describe('admin reports (KPIs)', () => {
  it('returns monthly series, breakdowns and totals', async () => {
    const { concierge, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    await bookAndPay(concierge.id, cyclist.token, window(500));
    await bookAndPay(concierge.id, cyclist.token, window(501));
    // A payout so the disbursement series is exercised.
    await api().post('/api/payouts/run').set(auth(admin.token)).send({ auto_process: true });

    const res = await api().get('/api/admin/reports').query({ months: 6 }).set(auth(admin.token));
    expect(res.status).toBe(200);
    expect(res.body.months).toBe(6);
    expect(Array.isArray(res.body.monthly)).toBe(true);
    expect(res.body.monthly).toHaveLength(6);
    // Each bucket has the expected keys.
    for (const m of res.body.monthly) {
      expect(m).toHaveProperty('month');
      expect(m).toHaveProperty('gmv');
      expect(m).toHaveProperty('commission');
      expect(m).toHaveProperty('payouts');
      expect(m).toHaveProperty('reservations');
    }

    // Totals reflect two paid reservations (2 * 4€ = 8€ GMV, commission 2 * 0.6 = 1.2€).
    expect(res.body.totals.gmv).toBeGreaterThanOrEqual(8);
    expect(res.body.totals.commission).toBeGreaterThanOrEqual(1.2);
    expect(res.body.totals.paid_out).toBeGreaterThan(0);

    // Breakdowns present.
    expect(res.body.reservations_by_status).toBeTruthy();
    const top = res.body.top_concierges;
    expect(Array.isArray(top)).toBe(true);
    expect(top.length).toBeGreaterThan(0);
    expect(top.length).toBeLessThanOrEqual(5);
    for (const entry of top) {
      expect(entry).toHaveProperty('concierge_id');
      expect(entry).toHaveProperty('name');
      expect(entry.revenue).toBeGreaterThan(0);
    }
    // Ranked by revenue, descending.
    const revenues = top.map((c: any) => c.revenue);
    expect([...revenues].sort((a: number, b: number) => b - a)).toEqual(revenues);

    // Clamps months into [1, 24].
    const clamped = await api().get('/api/admin/reports').query({ months: 999 }).set(auth(admin.token));
    expect(clamped.body.months).toBe(24);
  });

  it('reflects a refund in the totals (refunded commission excluded)', async () => {
    const { concierge, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const rid = await bookAndPay(concierge.id, cyclist.token, window(502));

    const before = await api().get('/api/admin/reports').set(auth(admin.token));
    const commissionBefore = before.body.totals.commission;

    await api().post(`/api/payments/${rid}/refund`).set(auth(admin.token)).send({ reason: 'Remboursement de test' });

    const after = await api().get('/api/admin/reports').set(auth(admin.token));
    expect(after.body.totals.commission).toBeLessThan(commissionBefore);
    expect(after.body.totals.refunded_count).toBeGreaterThanOrEqual(1);
  });

  it('forbids non-admins', async () => {
    const cyclist = await signup('cyclist');
    const res = await api().get('/api/admin/reports').set(auth(cyclist.token));
    expect(res.status).toBe(403);
  });
});
