import { describe, it, expect, beforeAll } from 'vitest';
import { api, signup, auth, createApprovedConcierge, window, pinCommissionRate, endServices } from './helpers.js';

async function bookAndPay(conciergeId: string, cyclistToken: string, w: { start_date: string; end_date: string }) {
  const created = await api().post('/api/reservations').set(auth(cyclistToken)).send({ concierge_id: conciergeId, ...w });
  await api().post(`/api/payments/${created.body.id}/confirm`).set(auth(cyclistToken));
  return created.body.id;
}

// The ledger is a global journal, so tests assert on reconciliation (a global
// invariant) and on deltas / per-reservation entries rather than absolute balances.
async function ledger(adminToken: string) {
  return (await api().get('/api/admin/ledger').query({ limit: 500 }).set(auth(adminToken))).body;
}
const sumFor = (body: any, reservationId: string, account: string) =>
  body.entries
    .filter((e: any) => e.reservation_id === reservationId && e.account === account)
    .reduce((s: number, e: any) => s + Number(e.amount), 0);

describe('general ledger (grand-livre)', () => {
  // Amounts below assume 15% / no fixed fee; another file may have changed it.
  beforeAll(async () => {
    await pinCommissionRate();
  });

  it('records a payment as a balanced commission split and stays reconciled', async () => {
    const { concierge, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const rid = await bookAndPay(concierge.id, cyclist.token, window(600)); // 4€ -> platform 0.6, owner 3.4

    const led = await ledger(admin.token);
    expect(led.reconciled).toBe(true);
    expect(sumFor(led, rid, 'gmv')).toBeCloseTo(4, 5);
    expect(sumFor(led, rid, 'platform_commission')).toBeCloseTo(0.6, 5);
    expect(sumFor(led, rid, 'owner_payable')).toBeCloseTo(3.4, 5);
    // Exactly 3 entries for this reservation's payment.
    expect(led.entries.filter((e: any) => e.reservation_id === rid && e.entry_type === 'payment')).toHaveLength(3);
  });

  it('moves owner payable to owner paid on a payout (delta)', async () => {
    const { concierge, admin, owner } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    await bookAndPay(concierge.id, cyclist.token, window(601));

    const before = await ledger(admin.token);
    await endServices(owner.userId);
    await api().post('/api/payouts/run').set(auth(admin.token)).send({ auto_process: true });
    const after = await ledger(admin.token);

    expect(after.reconciled).toBe(true);
    // A payout moves money from payable to paid — net of the host penalties it offsets
    // (the run batches all owners globally, some of whom may owe one): the deltas offset
    // exactly, and this owner's 3.4€ is part of the movement.
    const payableDelta = after.balances.owner_payable - before.balances.owner_payable;
    const paidDelta = after.balances.owner_paid - before.balances.owner_paid;
    const penaltyDelta = after.balances.host_penalty - before.balances.host_penalty;
    expect(payableDelta).toBeCloseTo(-(paidDelta + penaltyDelta), 5);
    expect(paidDelta).toBeGreaterThanOrEqual(3.4 - 1e-6);
  });

  it('stays reconciled across a full mixed flow (payment, dispute, payout, refund, cancellation)', async () => {
    const { concierge, admin, owner } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');

    const before = await ledger(admin.token);
    const r1 = await bookAndPay(concierge.id, cyclist.token, window(610));
    const r2 = await bookAndPay(concierge.id, cyclist.token, window(611));
    const r3 = await bookAndPay(concierge.id, cyclist.token, window(612));

    // Partial dispute refund of 1€ on r1 (commission still pending).
    const dispute = await api().post('/api/disputes').set(auth(cyclist.token)).send({ reservation_id: r1, reason: 'Prestation partielle litige' });
    await api().post(`/api/disputes/${dispute.body.id}/resolve`).set(auth(admin.token)).send({ refund_amount: 1 });
    // Pay everyone out.
    await endServices(owner.userId);
    await api().post('/api/payouts/run').set(auth(admin.token)).send({ auto_process: true });
    // Full admin refund on r2 (clawback from owner_paid).
    await api().post(`/api/payments/${r2}/refund`).set(auth(admin.token)).send({ reason: 'Remboursement de test' });
    // Cancel r3 (paid, far-future -> full refund, no fee).
    // Lot AG : le créneau est passé (`endServices`) — seul un admin peut encore l'annuler.
    await api().post(`/api/reservations/${r3}/cancel`).set(auth(admin.token));

    const after = await ledger(admin.token);
    expect(after.reconciled).toBe(true);

    // GMV +12 (3 × 4), refunds +9 (1 + 4 + 4); net movement in this flow = +3.
    expect(after.balances.gmv - before.balances.gmv).toBeCloseTo(12, 5);
    expect(after.balances.refund - before.balances.refund).toBeCloseTo(9, 5);
    const netDelta = after.net_in - before.net_in;
    const accountedDelta = after.accounted - before.accounted;
    expect(netDelta).toBeCloseTo(3, 5);
    expect(accountedDelta).toBeCloseTo(3, 5);
  });

  it('exports the ledger as CSV and forbids non-admins', async () => {
    const { concierge, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    await bookAndPay(concierge.id, cyclist.token, window(620));

    const csv = await api().get('/api/admin/ledger/export.csv').set(auth(admin.token));
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['content-disposition']).toContain('grand-livre.csv');
    expect(csv.text).toContain('Compte');
    expect(csv.text).toContain('gmv');

    const forbidden = await api().get('/api/admin/ledger').set(auth(cyclist.token));
    expect(forbidden.status).toBe(403);
  });
});
