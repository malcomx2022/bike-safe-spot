import { describe, it, expect } from 'vitest';
import { api, signup, auth, createApprovedConcierge, window } from './helpers.js';

describe('payments & authorization', () => {
  it('settles a payment (mock) and writes exactly one commission, idempotently', async () => {
    const { concierge, owner, admin } = await createApprovedConcierge(2);
    // Pin a known active commission version so the amount assertion is deterministic.
    await api()
      .post('/api/commission-settings')
      .set(auth(admin.token))
      .send({ commission_rate: 0.15, fixed_fee: 0, description: 'Taux épinglé par les tests' });
    const cyclist = await signup('cyclist');
    const created = await api()
      .post('/api/reservations')
      .set(auth(cyclist.token))
      .send({ concierge_id: concierge.id, ...window(5) });
    const reservationId = created.body.id;

    // mock mode: intent returns { mock: true }, confirm settles
    const intent = await api().post(`/api/payments/${reservationId}/intent`).set(auth(cyclist.token));
    expect(intent.body.mock).toBe(true);

    const confirm = await api().post(`/api/payments/${reservationId}/confirm`).set(auth(cyclist.token));
    expect(confirm.status).toBe(200);
    expect(confirm.body.payment_status).toBe('paid');
    expect(confirm.body.status).toBe('confirmed');

    // confirming again must not create a second commission
    await api().post(`/api/payments/${reservationId}/confirm`).set(auth(cyclist.token));

    const commissions = await api().get('/api/commissions/mine').query({ limit: 100 }).set(auth(owner.token));
    const mine = commissions.body.commissions.filter((c: any) => c.reservation_id === reservationId);
    expect(mine).toHaveLength(1);
    // 15% of 4€
    expect(mine[0].commission_amount).toBeCloseTo(0.6, 5);
    expect(mine[0].owner_payout_amount).toBeCloseTo(3.4, 5);
  });

  it('serves a PDF receipt for the paying cyclist and 403s others', async () => {
    const { concierge } = await createApprovedConcierge(2);
    const cyclist = await signup('cyclist');
    const other = await signup('cyclist');
    const created = await api()
      .post('/api/reservations')
      .set(auth(cyclist.token))
      .send({ concierge_id: concierge.id, ...window(6) });
    await api().post(`/api/payments/${created.body.id}/confirm`).set(auth(cyclist.token));

    const receipt = await api().get(`/api/payments/${created.body.id}/receipt`).set(auth(cyclist.token));
    expect(receipt.status).toBe(200);
    expect(receipt.headers['content-type']).toContain('application/pdf');

    const denied = await api().get(`/api/payments/${created.body.id}/receipt`).set(auth(other.token));
    expect(denied.status).toBe(403);
  });

  it('denies a cyclist access to admin stats (403)', async () => {
    const cyclist = await signup('cyclist');
    const res = await api().get('/api/admin/stats').set(auth(cyclist.token));
    expect(res.status).toBe(403);
  });
});
