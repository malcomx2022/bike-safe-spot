import { describe, it, expect } from 'vitest';
import { api, signup, auth, createApprovedConcierge, window, endServices } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { runPayouts } from '../src/payouts.js';

async function bookAndPay(conciergeId: string, cyclistToken: string, w: { start_date: string; end_date: string }) {
  const created = await api().post('/api/reservations').set(auth(cyclistToken)).send({ concierge_id: conciergeId, ...w });
  await api().post(`/api/payments/${created.body.id}/confirm`).set(auth(cyclistToken));
  return created.body.id;
}

async function ownerPendingCommissions(ownerToken: string) {
  const res = await api().get('/api/commissions/mine').query({ limit: 100 }).set(auth(ownerToken));
  return res.body.commissions.filter((c: any) => c.status === 'pending');
}

describe('automatic payouts (batch reversements)', () => {
  it('batches an owner’s due commissions and disburses them', async () => {
    const { concierge, owner, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const r1 = await bookAndPay(concierge.id, cyclist.token, window(300));
    const r2 = await bookAndPay(concierge.id, cyclist.token, window(301));

    const pending = await ownerPendingCommissions(owner.token);
    const expected = pending
      .filter((c: any) => [r1, r2].includes(c.reservation_id))
      .reduce((s: number, c: any) => s + Number(c.owner_payout_amount), 0);

    await endServices(owner.userId);
    const run = await api().post('/api/payouts/run').set(auth(admin.token)).send({});
    expect(run.status).toBe(201);
    const payout = run.body.payouts.find((p: any) => p.owner_id === owner.userId);
    expect(payout).toBeTruthy();
    expect(payout.status).toBe('pending');
    expect(payout.commission_count).toBe(2);
    expect(Number(payout.amount)).toBeCloseTo(expected, 5);

    // The commissions are now attached to the payout.
    const linked = await api().get(`/api/payouts/${payout.id}`).set(auth(admin.token));
    expect(linked.body.commissions).toHaveLength(2);
    expect(linked.body.commissions.every((c: any) => c.payout_id === payout.id)).toBe(true);

    // Disburse.
    const processed = await api().post(`/api/payouts/${payout.id}/process`).set(auth(admin.token));
    expect(processed.status).toBe(200);
    expect(processed.body.status).toBe('paid');
    expect(processed.body.processed_at).toBeTruthy();

    // Commissions are now paid.
    const stillPending = await ownerPendingCommissions(owner.token);
    expect(stillPending.filter((c: any) => [r1, r2].includes(c.reservation_id))).toHaveLength(0);
  });

  it('is idempotent: re-running does not re-batch already-batched commissions', async () => {
    const { concierge, owner, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    await bookAndPay(concierge.id, cyclist.token, window(310));

    await endServices(owner.userId);
    const first = await api().post('/api/payouts/run').set(auth(admin.token)).send({});
    expect(first.body.payouts.some((p: any) => p.owner_id === owner.userId)).toBe(true);

    await endServices(owner.userId);
    const second = await api().post('/api/payouts/run').set(auth(admin.token)).send({});
    expect(second.body.payouts.some((p: any) => p.owner_id === owner.userId)).toBe(false);
  });

  it('run + auto_process disburses in one step', async () => {
    const { concierge, owner, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    await bookAndPay(concierge.id, cyclist.token, window(320));

    await endServices(owner.userId);
    const run = await api().post('/api/payouts/run').set(auth(admin.token)).send({ auto_process: true });
    const payout = run.body.payouts.find((p: any) => p.owner_id === owner.userId);
    expect(payout.status).toBe('paid');
  });

  it('takes a refunded commission out of its unpaid batch; the rest still disburses', async () => {
    const { concierge, owner, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const r1 = await bookAndPay(concierge.id, cyclist.token, window(330));
    await bookAndPay(concierge.id, cyclist.token, window(331));

    await endServices(owner.userId);
    const run = await api().post('/api/payouts/run').set(auth(admin.token)).send({});
    const payout = run.body.payouts.find((p: any) => p.owner_id === owner.userId);
    expect(payout.commission_count).toBe(2);

    // Refund one reservation after batching. Avant : le lot échouait en entier et il fallait
    // l'annuler puis le régénérer ; la commission remboursée en sort, le lot est recalculé.
    await api().post(`/api/payments/${r1}/refund`).set(auth(admin.token)).send({ reason: 'Remboursement de test' });

    const processed = await api().post(`/api/payouts/${payout.id}/process`).set(auth(admin.token));
    expect(processed.status).toBe(200);
    expect(processed.body.status).toBe('paid');
    expect(processed.body.commission_count).toBe(1);
    expect(processed.body.amount).toBeCloseTo(payout.amount / 2, 5); // deux réservations identiques
  });

  it('retries only a failed payout', async () => {
    const { concierge, owner, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    await bookAndPay(concierge.id, cyclist.token, window(340));
    await endServices(owner.userId);
    const run = await api().post('/api/payouts/run').set(auth(admin.token)).send({});
    const payout = run.body.payouts.find((p: any) => p.owner_id === owner.userId);

    // A pending payout cannot be retried (must process it).
    const retryPending = await api().post(`/api/payouts/${payout.id}/retry`).set(auth(admin.token));
    expect(retryPending.status).toBe(400);
  });

  it('never leaves an empty batch or batches a commission twice under concurrent runs', async () => {
    const { concierge, owner, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const r1 = await bookAndPay(concierge.id, cyclist.token, window(360));
    const r2 = await bookAndPay(concierge.id, cyclist.token, window(361));

    // Lot AA : sur une instance, le verrou commun des tâches refuse le second passage (409) ;
    // la garde en base reste éprouvée par deux passages simultanés « de deux instances ».
    await endServices(owner.userId);
    const [a, b] = await Promise.all([
      api().post('/api/payouts/run').set(auth(admin.token)).send({}),
      api().post('/api/payouts/run').set(auth(admin.token)).send({}),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    await prisma.commission.updateMany({ where: { reservationId: { in: [r1, r2] } }, data: { payoutId: null } });
    await prisma.payout.deleteMany({ where: { ownerId: owner.userId } });
    await endServices(owner.userId);
    await Promise.all([runPayouts(), runPayouts()]);

    const payouts = await prisma.payout.findMany({ where: { ownerId: owner.userId } });
    // The losing run must delete its empty batch instead of leaving a payout that
    // would later be disbursed with no commission behind it.
    expect(payouts).toHaveLength(1);
    expect(payouts[0].commissionCount).toBe(2);

    const commissions = await prisma.commission.findMany({
      where: { reservationId: { in: [r1, r2] } },
    });
    expect(commissions).toHaveLength(2);
    expect(commissions.every((c) => c.payoutId === payouts[0].id)).toBe(true);
  });

  it('enforces authorization: owners see only their payouts; non-admins cannot run/process', async () => {
    const { concierge, owner, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    await bookAndPay(concierge.id, cyclist.token, window(350));
    await endServices(owner.userId);
    const run = await api().post('/api/payouts/run').set(auth(admin.token)).send({});
    const payout = run.body.payouts.find((p: any) => p.owner_id === owner.userId);

    // Another owner cannot see this payout.
    const other = await signup('owner');
    const otherList = await api().get('/api/payouts').query({ scope: 'owner' }).set(auth(other.token));
    expect(otherList.body.payouts.some((p: any) => p.id === payout.id)).toBe(false);

    // The rightful owner sees it.
    const ownerList = await api().get('/api/payouts').query({ scope: 'owner' }).set(auth(owner.token));
    expect(ownerList.body.payouts.some((p: any) => p.id === payout.id)).toBe(true);

    // Non-admin cannot run or process.
    expect((await api().post('/api/payouts/run').set(auth(owner.token)).send({})).status).toBe(403);
    expect((await api().post(`/api/payouts/${payout.id}/process`).set(auth(owner.token))).status).toBe(403);
  });
});
