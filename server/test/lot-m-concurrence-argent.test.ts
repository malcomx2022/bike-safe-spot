import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';

// Lot M : concurrence sur l'argent. Un remboursement tient la commission et son lot pendant
// l'appel Stripe ; création et virement d'un lot attendent, puis lisent l'état frais. Un
// remboursement de l'application jamais écrit est rattrapé ; une pénalité payée en ligne ne
// se compense plus sur un lot, et se solde au montant encaissé. SDK Stripe simulé.
const { stripeState, stub } = vi.hoisted(() => ({
  stripeState: { enabled: false },
  stub: {
    refunds: { create: vi.fn(), list: vi.fn() },
    transfers: { create: vi.fn(), createReversal: vi.fn(), list: vi.fn(async () => ({ data: [] })), listReversals: vi.fn() },
    paymentIntents: { create: vi.fn(), retrieve: vi.fn(), cancel: vi.fn() },
    accounts: { retrieve: vi.fn() },
  },
}));
vi.mock('../src/stripe.js', () => ({ getStripe: () => (stripeState.enabled ? stub : null) }));

import { api, signup, auth, createApprovedConcierge, window, pinCommissionRate, endServices } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { runPayouts, processPayout } from '../src/payouts.js';
import { syncExternalRefunds } from '../src/stripeSync.js';
import { settlePenaltyPayment } from '../src/penaltyRecovery.js';

type Site = Awaited<ReturnType<typeof createApprovedConcierge>>;
const HOUR = 3_600_000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let day = 2900;

/** Réservation de 4 € payée (mock) avec un PaymentIntent connu : plateforme 0,60, hôte 3,40. */
async function paidBooking(site: Site) {
  stripeState.enabled = false;
  const cyclist = await signup('cyclist');
  const r = await api().post('/api/reservations').set(auth(cyclist.token)).send({ concierge_id: site.concierge.id, ...window(day++) });
  expect(r.status).toBe(201);
  await api().post(`/api/payments/${r.body.id}/confirm`).set(auth(cyclist.token));
  const pi = `pi_m_${randomUUID()}`;
  await prisma.reservation.update({ where: { id: r.body.id }, data: { paymentIntentId: pi } });
  return { id: r.body.id as string, pi, cyclist };
}

const commissionOf = (reservationId: string) => prisma.commission.findUniqueOrThrow({ where: { reservationId } });
/** Remboursement admin : tout ce qui reste acquis. */
const adminRefund = (site: Site, id: string) =>
  api().post(`/api/payments/${id}/refund`).set(auth(site.admin.token)).send({ reason: 'Geste commercial' });
const appRefund = (id: string, cents: number, extra: Record<string, string> = {}) => ({
  id,
  amount: cents,
  status: 'succeeded',
  metadata: { source: 'bikeconciergerie', ...extra },
});

async function connectOwner(site: Site) {
  await prisma.profile.update({
    where: { id: site.owner.userId },
    data: { stripeAccountId: `acct_m_${site.owner.userId.slice(0, 8)}`, payoutsEnabled: true },
  });
}

beforeAll(async () => {
  await pinCommissionRate(0.15, 0);
});
afterAll(() => {
  stripeState.enabled = false;
});
beforeEach(() => {
  for (const group of Object.values(stub)) for (const fn of Object.values(group)) fn.mockReset();
  stub.refunds.create.mockResolvedValue({ id: `re_${randomUUID().slice(0, 8)}` });
  stub.transfers.create.mockResolvedValue({ id: 'tr_m' });
  stub.transfers.listReversals.mockResolvedValue({ data: [] });
});

describe('lot M — remboursement et lots de versement', () => {
  it('un lot créé pendant le remboursement attend et ne reprend pas la commission remboursée', async () => {
    const site = await createApprovedConcierge(5);
    const b = await paidBooking(site);
    stripeState.enabled = true;
    let run: Promise<unknown[]> | undefined;
    stub.refunds.create.mockImplementationOnce(async () => {
      await endServices(site.owner.userId);
      run = runPayouts();
      await sleep(400);
      return { id: 're_m_run' };
    });

    expect((await adminRefund(site, b.id)).status).toBe(200);
    await run;

    // Le lot attend le remboursement, puis lit la commission remboursée : rien à verser.
    const c = await commissionOf(b.id);
    expect(c).toMatchObject({ status: 'refunded', payoutId: null });
    expect(await prisma.payout.count({ where: { ownerId: site.owner.userId } })).toBe(0);
  });

  it('un virement lancé pendant le remboursement attend, puis vire le lot recalculé', async () => {
    const site = await createApprovedConcierge(5);
    const b1 = await paidBooking(site);
    const b2 = await paidBooking(site);
    await connectOwner(site);
    await endServices(site.owner.userId);
    await runPayouts();
    const payoutId = (await commissionOf(b1.id)).payoutId!;
    expect((await commissionOf(b2.id)).payoutId).toBe(payoutId);

    stripeState.enabled = true;
    let proc: Promise<unknown> | undefined;
    stub.refunds.create.mockImplementationOnce(async () => {
      proc = processPayout(payoutId);
      await sleep(400);
      return { id: 're_m_proc' };
    });
    expect((await adminRefund(site, b1.id)).status).toBe(200);
    await proc;

    // La commission remboursée est sortie du lot ; le lot vire la seule part de b2.
    const c1 = await commissionOf(b1.id);
    expect(c1).toMatchObject({ payoutId: null, status: 'refunded' });
    expect(stub.transfers.create).toHaveBeenCalledTimes(1);
    expect(stub.transfers.create.mock.calls[0][0].amount).toBe(340);
    const payout = await prisma.payout.findUniqueOrThrow({ where: { id: payoutId } });
    expect(payout).toMatchObject({ status: 'paid' });
    expect(Number(payout.amount)).toBeCloseTo(3.4, 5);
  });

  it('un lot dont le montant ne correspond plus à ses commissions est recalculé avant le virement', async () => {
    const site = await createApprovedConcierge(5);
    const b = await paidBooking(site);
    await connectOwner(site);
    await endServices(site.owner.userId);
    await runPayouts();
    const payoutId = (await commissionOf(b.id)).payoutId!;
    await prisma.payout.update({ where: { id: payoutId }, data: { amount: 99 } });

    stripeState.enabled = true;
    await processPayout(payoutId);
    expect(stub.transfers.create.mock.calls[0][0].amount).toBe(340);
    expect(Number((await prisma.payout.findUniqueOrThrow({ where: { id: payoutId } })).amount)).toBeCloseTo(3.4, 5);
  });

  it('un remboursement est refusé (409) pendant le virement de son lot', async () => {
    const site = await createApprovedConcierge(5);
    const b = await paidBooking(site);
    await endServices(site.owner.userId);
    await runPayouts();
    const payoutId = (await commissionOf(b.id)).payoutId!;
    await prisma.payout.update({ where: { id: payoutId }, data: { status: 'processing' } });
    stripeState.enabled = true;
    expect((await adminRefund(site, b.id)).status).toBe(409);
    expect(stub.refunds.create).not.toHaveBeenCalled();
  });
});

describe('lot M — remboursements de l’application jamais écrits', () => {
  it('la référence au grand-livre porte l’id du remboursement Stripe', async () => {
    const site = await createApprovedConcierge(5);
    const b = await paidBooking(site);
    stripeState.enabled = true;
    stub.refunds.create.mockResolvedValueOnce({ id: 're_m_written' });
    expect((await adminRefund(site, b.id)).status).toBe(200);
    const rows = await prisma.ledgerEntry.findMany({ where: { reservationId: b.id, account: 'refund' } });
    expect(rows.map((r) => r.reference)).toEqual([`RES-${b.id.slice(0, 8)}/re_m_written`]);

    // Le webhook qui suit ne le réécrit pas.
    stub.refunds.list.mockResolvedValue({ data: [appRefund('re_m_written', 400)] });
    expect(await syncExternalRefunds(b.pi)).toBe(0);
  });

  it('un remboursement émis par l’application mais jamais écrit est rattrapé, une fois', async () => {
    const site = await createApprovedConcierge(5);
    const b = await paidBooking(site);
    stripeState.enabled = true;
    stub.refunds.list.mockResolvedValue({ data: [appRefund('re_m_lost', 150)] });

    expect(await syncExternalRefunds(b.pi)).toBeCloseTo(1.5, 5);
    expect(await syncExternalRefunds(b.pi)).toBe(0);
    const r = await prisma.reservation.findUniqueOrThrow({ where: { id: b.id } });
    expect(r.paymentStatus).toBe('partially_refunded');
    const refunded = await prisma.ledgerEntry.aggregate({ where: { reservationId: b.id, account: 'refund' }, _sum: { amount: true } });
    expect(Number(refunded._sum.amount)).toBeCloseTo(1.5, 5);
  });

  it('le remboursement d’un paiement orphelin n’est jamais rattrapé', async () => {
    const site = await createApprovedConcierge(5);
    const b = await paidBooking(site);
    stripeState.enabled = true;
    stub.refunds.list.mockResolvedValue({ data: [appRefund('re_m_orphan', 400, { kind: 'orphan' })] });
    expect(await syncExternalRefunds(b.pi)).toBe(0);
  });
});

describe('lot M — remboursements simultanés d’un dépassement', () => {
  /** Dépassement de 6 € payé (mock), PaymentIntent connu. */
  async function paidOverstay(site: Site) {
    stripeState.enabled = false;
    const cyclist = await signup('cyclist');
    const r = await api().post('/api/reservations').set(auth(cyclist.token)).send({ concierge_id: site.concierge.id, ...window(day++, 10, 2) });
    const id = r.body.id as string;
    await api().post(`/api/payments/${id}/confirm`).set(auth(cyclist.token));
    const code = await api().get(`/api/validation/reservation/${id}`).set(auth(cyclist.token));
    await api().post('/api/validation/check-in/pin').set(auth(site.owner.token)).send({ pin_code: code.body.pin_code });
    const end = Date.now() - 2.5 * HOUR;
    await prisma.reservation.update({ where: { id }, data: { startDate: new Date(end - 2 * HOUR), endDate: new Date(end) } });
    await api().post('/api/validation/check-out').set(auth(site.owner.token)).send({ reservation_id: id });
    const paid = await api().post(`/api/payments/${id}/overstay/confirm`).set(auth(cyclist.token));
    expect(paid.status).toBe(200);
    await prisma.reservation.update({ where: { id }, data: { overstayPaymentIntentId: `pi_ovs_${randomUUID()}` } });
    return id;
  }

  it('deux remboursements simultanés de montants différents sont émis et écrits tous les deux', async () => {
    const site = await createApprovedConcierge(5);
    const id = await paidOverstay(site);
    const before = await prisma.reservation.findUniqueOrThrow({ where: { id } });
    expect(before.overstayStatus).toBe('paid');

    stripeState.enabled = true;
    stub.refunds.create.mockImplementation(async (_params: unknown, opts: { idempotencyKey: string }) => {
      await sleep(200);
      return { id: `re_${opts.idempotencyKey}` };
    });
    const refund = (amount: number) =>
      api().post(`/api/payments/${id}/overstay/refund`).set(auth(site.admin.token)).send({ amount, reason: 'Erreur de constat' });
    const [a, b] = await Promise.all([refund(2), refund(3)]);
    expect([a.status, b.status]).toEqual([200, 200]);

    // Avant le Lot M : les deux partaient chez Stripe, le second était refusé à l'écriture (409).
    expect(stub.refunds.create).toHaveBeenCalledTimes(2);
    const rows = await prisma.ledgerEntry.findMany({ where: { reservationId: id, account: 'refund', reference: { startsWith: 'OVS-' } } });
    expect(rows.reduce((s, r) => s + Number(r.amount), 0)).toBeCloseTo(5, 5);
    expect(rows.every((r) => r.reference.includes('/re_overstay_refund_'))).toBe(true);
  });
});

describe('lot M — paiement direct d’une pénalité', () => {
  /** Réservation payée puis annulée par l'hôte : une pénalité naît. */
  async function hostCancels(site: Site) {
    const b = await paidBooking(site);
    const res = await api().post(`/api/reservations/${b.id}/owner-cancel`).set(auth(site.owner.token)).send({ reason: 'Fermeture exceptionnelle' });
    expect(res.status).toBe(200);
    return prisma.hostPenalty.findUniqueOrThrow({ where: { reservationId: b.id } });
  }

  it('un lot créé pendant l’ouverture du paiement ne compense pas la pénalité', async () => {
    const site = await createApprovedConcierge(5);
    const p = await hostCancels(site);
    await paidBooking(site); // une vente due : de quoi compenser
    stripeState.enabled = true;
    let run: Promise<unknown[]> | undefined;
    const intentId = `pi_pen_${randomUUID()}`;
    stub.paymentIntents.create.mockImplementationOnce(async () => {
      await endServices(site.owner.userId);
      run = runPayouts();
      await sleep(400);
      return { id: intentId, client_secret: 'cs_m' };
    });

    const res = await api().post(`/api/penalties/${p.id}/payment/intent`).set(auth(site.owner.token));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ mock: false, client_secret: 'cs_m', amount: Number(p.amount) });
    await run;

    const fresh = await prisma.hostPenalty.findUniqueOrThrow({ where: { id: p.id } });
    // Avant le Lot M : le lot créé pendant l'appel Stripe en rattachait une part.
    expect(fresh).toMatchObject({ payoutId: null, paymentIntentId: intentId });
    expect(Number(fresh.offsetAmount)).toBe(0);
  });

  it('un paiement inférieur au reste dû ne solde rien', async () => {
    const site = await createApprovedConcierge(5);
    const p = await hostCancels(site);
    await expect(settlePenaltyPayment(p.id, { amountReceived: Number(p.amount) - 1 })).rejects.toMatchObject({ status: 409 });
    expect((await prisma.hostPenalty.findUniqueOrThrow({ where: { id: p.id } })).status).toBe('pending');
  });

  it('un paiement supérieur solde la pénalité et trace l’excédent à rendre', async () => {
    const site = await createApprovedConcierge(5);
    const p = await hostCancels(site);
    const settled = await settlePenaltyPayment(p.id, { amountReceived: Number(p.amount) + 2 });
    expect(settled.status).toBe('settled');
    expect(Number(settled.paidAmount)).toBeCloseTo(Number(p.amount), 5);
    const audit = await prisma.auditLog.findFirst({ where: { action: 'penalty.pay', targetId: p.id } });
    expect((audit?.metadata as { excess?: number }).excess).toBeCloseTo(2, 5);
  });

  it('le webhook solde au montant encaissé', async () => {
    const site = await createApprovedConcierge(5);
    const p = await hostCancels(site);
    // Montant reçu = reste dû : soldée ; rejouée : rien de plus.
    await settlePenaltyPayment(p.id, { amountReceived: Number(p.amount) });
    await settlePenaltyPayment(p.id, { amountReceived: Number(p.amount) });
    const rows = await prisma.ledgerEntry.findMany({ where: { account: 'host_payment', reference: `PEN-${p.id.slice(0, 8).toUpperCase()}` } });
    expect(rows).toHaveLength(1);
  });
});
