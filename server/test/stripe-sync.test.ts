import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';

// P1-7b : synchronisation des remboursements et contestations faits hors application.
// SDK Stripe simulé ; désactivé pendant la mise en place (paiement en mode mock).
const { stripeState, stub } = vi.hoisted(() => ({
  stripeState: { enabled: false },
  stub: {
    refunds: { list: vi.fn(), create: vi.fn() },
    transfers: { createReversal: vi.fn(), list: vi.fn(async () => ({ data: [] })), listReversals: vi.fn(async () => ({ data: [] })) },
  },
}));
vi.mock('../src/stripe.js', () => ({ getStripe: () => (stripeState.enabled ? stub : null) }));

import { api, signup, auth, createApprovedConcierge, window, pinCommissionRate } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { syncExternalRefunds, holdForChargeback, closeChargeback } from '../src/stripeSync.js';

let day = 1500;

// 4 € payés, commission 15 % : plateforme 0,60, hôte 3,40.
async function paidReservation() {
  stripeState.enabled = false;
  const { concierge, admin, owner } = await createApprovedConcierge(5);
  const cyclist = await signup('cyclist');
  const created = await api()
    .post('/api/reservations')
    .set(auth(cyclist.token))
    .send({ concierge_id: concierge.id, ...window(day++) });
  await api().post(`/api/payments/${created.body.id}/confirm`).set(auth(cyclist.token));
  const pi = `pi_test_${randomUUID()}`;
  await prisma.reservation.update({ where: { id: created.body.id }, data: { paymentIntentId: pi } });
  stripeState.enabled = true;
  return { id: created.body.id as string, pi, admin, owner };
}

const refund = (cents: number, metadata: Record<string, string> = {}) => ({ amount: cents, status: 'succeeded', metadata });
const ledger = (reservationId: string) => prisma.ledgerEntry.findMany({ where: { reservationId } });
const sum = (rows: { account: string; amount: unknown }[], account: string) =>
  rows.filter((r) => r.account === account).reduce((s, r) => s + Number(r.amount), 0);
const state = (id: string) =>
  prisma.reservation.findUniqueOrThrow({ where: { id }, include: { commission: true } });

describe('Stripe sync (P1-7b)', () => {
  beforeAll(async () => {
    await pinCommissionRate(0.15, 0);
  });
  beforeEach(() => {
    stub.refunds.list.mockReset();
    stub.refunds.create.mockReset().mockResolvedValue({ id: 're_app' });
    stub.transfers.createReversal.mockReset();
  });

  // Lot M : un remboursement de l'application est ignoré quand il est écrit (voir
  // lot-m-concurrence-argent.test.ts) ; absent du grand-livre, il est rattrapé.
  it('writes a refund made in the Stripe dashboard once, pro rata', async () => {
    const { id, pi } = await paidReservation();
    stub.refunds.list.mockResolvedValue({ data: [refund(200)] });

    expect(await syncExternalRefunds(pi)).toBeCloseTo(2, 5);
    const r = await state(id);
    expect(r.paymentStatus).toBe('partially_refunded');
    expect(Number(r.commission!.ownerPayoutAmount)).toBeCloseTo(1.7, 5);
    const rows = await ledger(id);
    expect(sum(rows, 'refund')).toBeCloseTo(2, 5);
    expect(rows.some((e) => e.reference === `STRIPE-${pi}`)).toBe(true);

    // Webhook rejoué : rien de plus.
    expect(await syncExternalRefunds(pi)).toBe(0);
    expect(sum(await ledger(id), 'refund')).toBeCloseTo(2, 5);
  });

  it('does not count twice an app refund issued before refunds were tagged', async () => {
    const { id, pi, admin } = await paidReservation();
    // Remboursement par la route admin (écrit au grand-livre), puis une liste Stripe où ce
    // même remboursement n'a pas la marque de l'application.
    const res = await api().post(`/api/payments/${id}/refund`).set(auth(admin.token)).send({ reason: 'Test ancien' });
    expect(res.status).toBe(200);
    expect(stub.refunds.create.mock.calls[0][0].metadata).toEqual({ source: 'bikeconciergerie' });
    stub.refunds.list.mockResolvedValue({ data: [refund(400)] });

    expect(await syncExternalRefunds(pi)).toBe(0);
    expect(sum(await ledger(id), 'refund')).toBeCloseTo(4, 5);
  });

  it('freezes the commission during a chargeback and releases it when won', async () => {
    const { id, pi, admin, owner } = await paidReservation();
    const dispute = { id: `dp_${randomUUID()}`, payment_intent: pi, amount: 400, status: 'needs_response', reason: 'fraudulent' };

    await holdForChargeback(dispute);
    expect((await state(id)).commission!.status).toBe('on_hold');

    // Gelée : aucun lot ne la reprend.
    const run = await api().post('/api/payouts/run').set(auth(admin.token)).send({ auto_process: false });
    expect(run.body.payouts.find((p: { owner_id: string }) => p.owner_id === owner.userId)).toBeUndefined();

    await closeChargeback({ ...dispute, status: 'won' });
    expect((await state(id)).commission!.status).toBe('pending');
    expect(sum(await ledger(id), 'refund')).toBe(0);
  });

  it('writes a lost chargeback as a refund, only once', async () => {
    const { id, pi } = await paidReservation();
    const dispute = { id: `dp_${randomUUID()}`, payment_intent: pi, amount: 400, status: 'needs_response' };
    await holdForChargeback(dispute);

    await closeChargeback({ ...dispute, status: 'lost' });
    await closeChargeback({ ...dispute, status: 'lost' }); // livraison répétée

    const r = await state(id);
    expect(r.paymentStatus).toBe('refunded');
    expect(r.commission!.status).toBe('refunded');
    const rows = await ledger(id);
    expect(sum(rows, 'refund')).toBeCloseTo(4, 5);
    expect(sum(rows, 'owner_payable')).toBeCloseTo(0, 5);
    expect(sum(rows, 'platform_commission')).toBeCloseTo(0, 5);
  });
});
