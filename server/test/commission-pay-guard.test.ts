import { describe, it, expect } from 'vitest';
import { api, signup, auth, createApprovedConcierge, window } from './helpers.js';

async function paidReservation(conciergeId: string, cyclistToken: string, dayOffset: number) {
  const created = await api()
    .post('/api/reservations')
    .set(auth(cyclistToken))
    .send({ concierge_id: conciergeId, ...window(dayOffset) });
  await api().post(`/api/payments/${created.body.id}/confirm`).set(auth(cyclistToken));
  return created.body.id;
}

const commissionOf = async (adminToken: string, reservationId: string) => {
  const res = await api().get('/api/commissions?scope=admin').set(auth(adminToken));
  return res.body.find((c: { reservation_id: string }) => c.reservation_id === reservationId);
};

describe('manual commission payment vs payout batches', () => {
  it('refuses to mark a batched commission as paid, and the batch still disburses', async () => {
    const { concierge, admin, owner } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const reservationId = await paidReservation(concierge.id, cyclist.token, 910);

    const run = await api()
      .post('/api/payouts/run')
      .set(auth(admin.token))
      .send({ auto_process: false });
    // Other owners may still have pending commissions on a shared test database:
    // select this owner's batch instead of assuming it is the first one.
    const payout = run.body.payouts.find((p: { owner_id: string }) => p.owner_id === owner.userId);
    expect(payout).toBeTruthy();

    const commission = await commissionOf(admin.token, reservationId);
    expect(commission.payout_reference).toBe(payout.reference);

    // Sans cette garde, la commission passait `paid` et rendait le lot « périmé » :
    // `processPayout` le faisait alors échouer en entier.
    const single = await api()
      .post(`/api/commissions/${commission.id}/pay`)
      .set(auth(admin.token));
    expect(single.status).toBe(400);
    expect(single.body.error).toContain(payout.reference);

    const bulk = await api()
      .post('/api/commissions/pay')
      .set(auth(admin.token))
      .send({ ids: [commission.id] });
    expect(bulk.status).toBe(400);

    const processed = await api()
      .post(`/api/payouts/${payout.id}/process`)
      .set(auth(admin.token));
    expect(processed.body.status).toBe('paid');
  });

  it('still allows an ungrouped commission, and records it in the audit log', async () => {
    const { concierge, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const reservationId = await paidReservation(concierge.id, cyclist.token, 911);

    const commission = await commissionOf(admin.token, reservationId);
    expect(commission.payout_reference).toBeUndefined();

    const res = await api().post(`/api/commissions/${commission.id}/pay`).set(auth(admin.token));
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('paid');

    // Un mouvement d'argent déclaré doit laisser une trace, comme les lots.
    const audit = await api()
      .get('/api/admin/audit-logs')
      .query({ action: 'commission.mark_paid' })
      .set(auth(admin.token));
    const entry = audit.body.logs.find(
      (l: { target_id: string }) => l.target_id === commission.id,
    );
    expect(entry).toBeTruthy();
    expect(entry.metadata.reservation_id).toBe(reservationId);
  });

  it('lets a cancelled batch release its commissions for manual settlement', async () => {
    const { concierge, admin, owner } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const reservationId = await paidReservation(concierge.id, cyclist.token, 912);

    const run = await api()
      .post('/api/payouts/run')
      .set(auth(admin.token))
      .send({ auto_process: false });
    const payout = run.body.payouts.find((p: { owner_id: string }) => p.owner_id === owner.userId);
    expect(payout).toBeTruthy();
    await api().post(`/api/payouts/${payout.id}/cancel`).set(auth(admin.token));

    const commission = await commissionOf(admin.token, reservationId);
    const res = await api().post(`/api/commissions/${commission.id}/pay`).set(auth(admin.token));
    expect(res.status).toBe(200);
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

    const res = await api().get('/api/commissions?scope=owner').set(auth(owner.token));
    expect(res.status).toBe(200);
    expect(res.body[0].owner_profile).toBeUndefined();
  });
});
