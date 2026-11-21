import { describe, it, expect } from 'vitest';
import { api, signup, auth, createApprovedConcierge, window } from './helpers.js';

async function book(conciergeId: string, token: string, dayOffset: number) {
  const res = await api()
    .post('/api/reservations')
    .set(auth(token))
    .send({ concierge_id: conciergeId, ...window(dayOffset) });
  expect(res.status).toBe(201);
  return res.body.id as string;
}

describe('payment guards', () => {
  it('refuses to settle a cancelled (unpaid) reservation', async () => {
    const { concierge } = await createApprovedConcierge(2);
    const cyclist = await signup('cyclist');
    const id = await book(concierge.id, cyclist.token, 420);

    const cancelled = await api().post(`/api/reservations/${id}/cancel`).set(auth(cyclist.token));
    expect(cancelled.status).toBe(200);

    const confirm = await api().post(`/api/payments/${id}/confirm`).set(auth(cyclist.token));
    expect(confirm.status).toBe(409);

    // The reservation is still cancelled and has not been paid.
    const after = await api().get(`/api/reservations/${id}`).set(auth(cyclist.token));
    expect(after.body.status).toBe('cancelled');
    expect(after.body.payment_status).toBe('pending');
  });

  it('refuses to create a payment intent for a cancelled reservation', async () => {
    const { concierge } = await createApprovedConcierge(2);
    const cyclist = await signup('cyclist');
    const id = await book(concierge.id, cyclist.token, 421);

    await api().post(`/api/reservations/${id}/cancel`).set(auth(cyclist.token));

    const intent = await api().post(`/api/payments/${id}/intent`).set(auth(cyclist.token));
    expect(intent.status).toBe(409);
  });

  it('keeps confirm idempotent for an already paid reservation', async () => {
    const { concierge } = await createApprovedConcierge(2);
    const cyclist = await signup('cyclist');
    const id = await book(concierge.id, cyclist.token, 422);

    expect((await api().post(`/api/payments/${id}/confirm`).set(auth(cyclist.token))).status).toBe(200);
    // A second confirm is a no-op, not a 409: the money was already settled once.
    expect((await api().post(`/api/payments/${id}/confirm`).set(auth(cyclist.token))).status).toBe(200);

    const after = await api().get(`/api/reservations/${id}`).set(auth(cyclist.token));
    expect(after.body.status).toBe('confirmed');
    expect(after.body.payment_status).toBe('paid');
  });
});
