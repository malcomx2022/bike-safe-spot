import { describe, it, expect } from 'vitest';
import { api, signup, auth, createApprovedConcierge, window, endServices } from './helpers.js';

async function paidReservation(conciergeId: string, cyclistToken: string, dayOffset: number) {
  const created = await api()
    .post('/api/reservations')
    .set(auth(cyclistToken))
    .send({ concierge_id: conciergeId, ...window(dayOffset) });
  await api().post(`/api/payments/${created.body.id}/confirm`).set(auth(cyclistToken));
  return created.body.id;
}

const commissionOf = async (adminToken: string, reservationId: string) => {
  const res = await api()
    .get('/api/commissions/admin')
    .query({ reservation_id: reservationId })
    .set(auth(adminToken));
  return res.body.commissions.find((c: { reservation_id: string }) => c.reservation_id === reservationId);
};

describe('commission settlement only through payout batches (P1-13)', () => {
  it('offers no route that marks a commission paid without a transfer', async () => {
    const { concierge, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const reservationId = await paidReservation(concierge.id, cyclist.token, 910);
    const commission = await commissionOf(admin.token, reservationId);

    // Ces routes passaient la commission `paid` sans virement ni écriture au grand-livre.
    const single = await api().post(`/api/commissions/${commission.id}/pay`).set(auth(admin.token));
    expect(single.status).toBe(404);
    const bulk = await api().post('/api/commissions/pay').set(auth(admin.token)).send({ ids: [commission.id] });
    expect(bulk.status).toBe(404);

    const after = await commissionOf(admin.token, reservationId);
    expect(after.status).toBe('pending');
    expect(after.paid_at).toBeNull();
  });

  it('puts the commissions of a cancelled batch into the next one, which disburses them', async () => {
    const { concierge, admin, owner } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const reservationId = await paidReservation(concierge.id, cyclist.token, 912);

    const run = async () => {
      await endServices(owner.userId);
      return api().post('/api/payouts/run').set(auth(admin.token)).send({ auto_process: false });
    };
    // Other owners may still have pending commissions on a shared test database:
    // select this owner's batch instead of assuming it is the first one.
    const mine = (body: { payouts: { owner_id: string }[] }) =>
      body.payouts.find((p) => p.owner_id === owner.userId) as { id: string; reference: string } | undefined;

    const first = mine((await run()).body);
    expect(first).toBeTruthy();
    await api().post(`/api/payouts/${first!.id}/cancel`).set(auth(admin.token));
    expect((await commissionOf(admin.token, reservationId)).payout_reference).toBeUndefined();

    const second = mine((await run()).body);
    expect(second).toBeTruthy();
    expect(second!.id).not.toBe(first!.id);
    expect((await commissionOf(admin.token, reservationId)).payout_reference).toBe(second!.reference);

    const processed = await api().post(`/api/payouts/${second!.id}/process`).set(auth(admin.token));
    expect(processed.body.status).toBe('paid');
    expect((await commissionOf(admin.token, reservationId)).status).toBe('paid');
  });

  it('exposes the owner and the batch reference so the console needs no extra call', async () => {
    const { concierge, admin, owner } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const reservationId = await paidReservation(concierge.id, cyclist.token, 913);

    const commission = await commissionOf(admin.token, reservationId);
    expect(commission.owner_profile.email).toBe(owner.email);
    expect(commission.reservations.concierge_services.name).toBe(concierge.name);
  });

  it('keeps the owner scope free of the admin-only joins', async () => {
    const { concierge, owner } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    await paidReservation(concierge.id, cyclist.token, 914);

    const res = await api().get('/api/commissions/mine').set(auth(owner.token));
    expect(res.status).toBe(200);
    expect(res.body.commissions[0].owner_profile).toBeUndefined();
  });
});
