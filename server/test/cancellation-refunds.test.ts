import { describe, it, expect, beforeAll } from 'vitest';
import { api, signup, auth, ADMIN_CODE, pinCommissionRate, endServices } from './helpers.js';
import { splitRefund } from '../src/refunds.js';

// P1-9 / P1-10 : une seule règle d'annulation, frais partagés au prorata.
// Taux épinglé à 15 % sans frais fixe : 4 € payés => plateforme 0,60, hôte 3,40.

async function lateBooking(feeRate: number) {
  const admin = await signup('admin', { adminCode: ADMIN_CODE });
  const owner = await signup('owner');
  const c = await api()
    .post('/api/concierges')
    .set(auth(owner.token))
    .send({
      name: `Late-${Date.now()}`, address: '1 rue C', city: 'Lyon', postal_code: '69001',
      hourly_rate: 2, daily_rate: 15, capacity: 5,
      cancellation_cutoff_hours: 24, cancellation_fee_rate: feeRate,
    });
  await api().post(`/api/concierges/${c.body.id}/approve`).set(auth(admin.token));
  const cyclist = await signup('cyclist');
  // Dans le délai de 24 h : les frais s'appliquent. Fin dérivée du début (2 h => 4 €).
  const startMs = Date.now() + 3_600_000;
  const r = await api()
    .post('/api/reservations')
    .set(auth(cyclist.token))
    .send({
      concierge_id: c.body.id,
      start_date: new Date(startMs).toISOString(),
      end_date: new Date(startMs + 2 * 3_600_000).toISOString(),
    });
  await api().post(`/api/payments/${r.body.id}/confirm`).set(auth(cyclist.token));
  return { admin, owner, cyclist, reservationId: r.body.id as string };
}

async function ledgerOf(adminToken: string, reservationId: string) {
  const body = (await api().get('/api/admin/ledger').query({ limit: 500 }).set(auth(adminToken))).body;
  const sum = (account: string) =>
    body.entries
      .filter((e: any) => e.reservation_id === reservationId && e.account === account)
      .reduce((s: number, e: any) => s + Number(e.amount), 0);
  return { reconciled: body.reconciled as boolean, sum };
}

async function commissionOf(adminToken: string, reservationId: string) {
  const res = await api()
    .get('/api/commissions/admin')
    .query({ reservation_id: reservationId })
    .set(auth(adminToken));
  return res.body.commissions.find((c: { reservation_id: string }) => c.reservation_id === reservationId);
}

describe('splitRefund', () => {
  it('splits to the cent, each share bounded', () => {
    expect(splitRefund(0.6, 3.4, 2, 'prorata')).toEqual({ platformCut: 0.3, ownerCut: 1.7 });
    const odd = splitRefund(1, 2, 1, 'prorata');
    expect(odd.platformCut + odd.ownerCut).toBeCloseTo(1, 10);
    expect(splitRefund(0.6, 3.4, 4, 'prorata')).toEqual({ platformCut: 0.6, ownerCut: 3.4 });
    expect(splitRefund(0.6, 3.4, 3.5, 'owner_first')).toEqual({ ownerCut: 3.4, platformCut: 0.1 });
  });
});

describe('late cancellation (P1-9 / P1-10)', () => {
  beforeAll(async () => {
    await pinCommissionRate(0.15, 0);
  });

  it('shares a partial fee pro rata, keeps the payment partially refunded and the receipt', async () => {
    const { admin, cyclist, reservationId } = await lateBooking(0.5);

    const cancel = await api().post(`/api/reservations/${reservationId}/cancel`).set(auth(cyclist.token));
    expect(cancel.status).toBe(200);
    expect(cancel.body.status).toBe('cancelled');
    expect(cancel.body.payment_status).toBe('partially_refunded');
    expect(cancel.body.refund_amount).toBeCloseTo(2, 5);
    expect(cancel.body.cancellation_fee).toBeCloseTo(2, 5);

    // L'hôte garde sa part des frais (avant : 0 €), la commission reste due.
    const commission = await commissionOf(admin.token, reservationId);
    expect(commission.status).toBe('pending');
    expect(Number(commission.owner_payout_amount)).toBeCloseTo(1.7, 5);
    expect(Number(commission.platform_amount)).toBeCloseTo(0.3, 5);

    const led = await ledgerOf(admin.token, reservationId);
    expect(led.reconciled).toBe(true);
    expect(led.sum('refund')).toBeCloseTo(2, 5);
    expect(led.sum('cancellation_fee')).toBeCloseTo(0.3, 5);
    expect(led.sum('platform_commission')).toBeCloseTo(0, 5);
    expect(led.sum('owner_payable')).toBeCloseTo(1.7, 5);

    const receipt = await api().get(`/api/payments/${reservationId}/receipt`).set(auth(cyclist.token));
    expect(receipt.status).toBe(200);
    expect(receipt.headers['content-type']).toContain('application/pdf');
  });

  it('writes the fee and keeps the owner share on a 100 % fee (no refund)', async () => {
    const { admin, cyclist, reservationId } = await lateBooking(1);

    const cancel = await api().post(`/api/reservations/${reservationId}/cancel`).set(auth(cyclist.token));
    expect(cancel.status).toBe(200);
    expect(cancel.body.status).toBe('cancelled');
    expect(cancel.body.payment_status).toBe('paid');
    expect(cancel.body.refund_amount).toBe(0);
    expect(cancel.body.cancellation_fee).toBeCloseTo(4, 5);

    const commission = await commissionOf(admin.token, reservationId);
    expect(commission.status).toBe('pending');
    expect(Number(commission.owner_payout_amount)).toBeCloseTo(3.4, 5);

    // Avant : aucune écriture. La part plateforme passe en frais d'annulation.
    const led = await ledgerOf(admin.token, reservationId);
    expect(led.reconciled).toBe(true);
    expect(led.sum('refund')).toBeCloseTo(0, 5);
    expect(led.sum('cancellation_fee')).toBeCloseTo(0.6, 5);
    expect(led.sum('platform_commission')).toBeCloseTo(0, 5);
    expect(led.sum('owner_payable')).toBeCloseTo(3.4, 5);
  });

  it('lets an admin settle a dispute on a partially refunded booking, within what is left', async () => {
    const { admin, cyclist, reservationId } = await lateBooking(0.5);
    await api().post(`/api/reservations/${reservationId}/cancel`).set(auth(cyclist.token));

    const dispute = await api()
      .post('/api/disputes')
      .set(auth(cyclist.token))
      .send({ reservation_id: reservationId, reason: 'Frais d’annulation contestés' });
    expect(dispute.status).toBe(201);

    const tooMuch = await api()
      .post(`/api/disputes/${dispute.body.id}/resolve`)
      .set(auth(admin.token))
      .send({ refund_amount: 2.5 });
    expect(tooMuch.status).toBe(400);

    // Avant : `resolve` exigeait `paid`, ce litige ne pouvait jamais être tranché.
    const resolved = await api()
      .post(`/api/disputes/${dispute.body.id}/resolve`)
      .set(auth(admin.token))
      .send({ refund_amount: 2 });
    expect(resolved.status).toBe(200);

    const commission = await commissionOf(admin.token, reservationId);
    expect(commission.status).toBe('refunded');
    const led = await ledgerOf(admin.token, reservationId);
    expect(led.reconciled).toBe(true);
    expect(led.sum('refund')).toBeCloseTo(4, 5);
  });

  it('takes a refunded commission out of its unpaid batch; the next batch pays what is left', async () => {
    const { admin, owner, reservationId } = await lateBooking(0.5);
    const run = async () => {
      await endServices(owner.userId);
      return api().post('/api/payouts/run').set(auth(admin.token)).send({ auto_process: false });
    };
    const mine = (body: { payouts: { id: string; owner_id: string; amount: number }[] }) =>
      body.payouts.find((p) => p.owner_id === owner.userId);

    const first = mine((await run()).body);
    expect(first?.amount).toBeCloseTo(3.4, 5);

    // Lot AG : le créneau est passé (`endServices`) — seul un admin peut encore l'annuler.
    await api().post(`/api/reservations/${reservationId}/cancel`).set(auth(admin.token));

    // Le montant du lot était figé : sans détachement, il aurait versé 3,40 € au lieu de 1,70 €.
    const payouts = await api().get('/api/payouts').query({ scope: 'admin', limit: 100 }).set(auth(admin.token));
    expect(payouts.body.payouts.find((p: { id: string }) => p.id === first!.id).status).toBe('cancelled');
    expect((await commissionOf(admin.token, reservationId)).payout_reference).toBeUndefined();

    const second = mine((await run()).body);
    expect(second?.amount).toBeCloseTo(1.7, 5);
  });

  it('lets an admin refund what is left of a partially refunded booking', async () => {
    const { admin, cyclist, reservationId } = await lateBooking(0.5);
    await api().post(`/api/reservations/${reservationId}/cancel`).set(auth(cyclist.token));

    const refund = await api()
      .post(`/api/payments/${reservationId}/refund`)
      .set(auth(admin.token))
      .send({ reason: 'Geste commercial' });
    expect(refund.status).toBe(200);
    expect(refund.body.payment_status).toBe('refunded');

    const led = await ledgerOf(admin.token, reservationId);
    expect(led.reconciled).toBe(true);
    expect(led.sum('refund')).toBeCloseTo(4, 5);
    expect(led.sum('owner_payable')).toBeCloseTo(0, 5);
    expect(led.sum('cancellation_fee') + led.sum('platform_commission')).toBeCloseTo(0, 5);
  });
});
