import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';

// Lot T : argent. Une pénalité ouverte en paiement ne revient pas dans le lot qu'elle quitte
// (elle était perçue deux fois) et un paiement abandonné est libéré ; une réservation
// remboursée en entier pendant le dépôt reste en cours ; la reprise d'un dépassement est rendue
// si Stripe refuse le remboursement ; après une annulation, les frais retenus se remboursent
// depuis leur compte ; un lot à 0 € se finalise sans virement ; le rapprochement couvre les
// périodes de pass et ignore les contestations. SDK Stripe simulé.
const { stripeState, stub } = vi.hoisted(() => ({
  stripeState: { enabled: false },
  stub: {
    refunds: { create: vi.fn(), list: vi.fn() },
    transfers: { create: vi.fn(), createReversal: vi.fn(), list: vi.fn(async () => ({ data: [] })), listReversals: vi.fn(), updateReversal: vi.fn(), retrieve: vi.fn() },
    paymentIntents: { create: vi.fn(), retrieve: vi.fn(), cancel: vi.fn() },
    invoices: { retrieve: vi.fn() },
    invoicePayments: { list: vi.fn() },
    accounts: { retrieve: vi.fn() },
  },
}));
vi.mock('../src/stripe.js', () => ({ getStripe: () => (stripeState.enabled ? stub : null) }));

import { api, signup, auth, createApprovedConcierge, window, pinCommissionRate, endServices } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { runPayouts, processPayout } from '../src/payouts.js';
import { releaseAbandonedPenaltyPayments, settlePenaltyPayment, PENALTY_PAYMENT_ABANDON_HOURS } from '../src/penaltyRecovery.js';
import { recordRefund } from '../src/refunds.js';
import { reconcileWithStripe } from '../src/stripeReconciliation.js';

type Site = Awaited<ReturnType<typeof createApprovedConcierge>>;
const HOUR = 3_600_000;
let day = 3300;

/** Réservation de 4 € payée (mock) avec un PaymentIntent connu : plateforme 0,60, hôte 3,40. */
async function paidBooking(site: Site) {
  stripeState.enabled = false;
  const cyclist = await signup('cyclist');
  const r = await api().post('/api/reservations').set(auth(cyclist.token)).send({ concierge_id: site.concierge.id, ...window(day++) });
  expect(r.status).toBe(201);
  await api().post(`/api/payments/${r.body.id}/confirm`).set(auth(cyclist.token));
  const pi = `pi_t_${randomUUID()}`;
  await prisma.reservation.update({ where: { id: r.body.id }, data: { paymentIntentId: pi } });
  return { id: r.body.id as string, pi, cyclist };
}

/** Réservation payée puis annulée par l'hôte : une pénalité naît. */
async function hostCancels(site: Site) {
  const b = await paidBooking(site);
  const res = await api().post(`/api/reservations/${b.id}/owner-cancel`).set(auth(site.owner.token)).send({ reason: 'Fermeture exceptionnelle' });
  expect(res.status).toBe(200);
  return prisma.hostPenalty.findUniqueOrThrow({ where: { reservationId: b.id } });
}

async function connectOwner(site: Site) {
  await prisma.profile.update({
    where: { id: site.owner.userId },
    data: { stripeAccountId: `acct_t_${site.owner.userId.slice(0, 8)}`, payoutsEnabled: true },
  });
}

/** Pénalité rattachée (en partie) au lot non versé de son hôte. */
async function penaltyInPendingLot() {
  const site = await createApprovedConcierge(5);
  const p = await hostCancels(site);
  await paidBooking(site);
  await paidBooking(site);
  stripeState.enabled = false;
  await endServices(site.owner.userId);
  const lots = await runPayouts();
  const lot = lots.find((l) => l.ownerId === site.owner.userId)!;
  const attached = await prisma.hostPenalty.findUniqueOrThrow({ where: { id: p.id } });
  expect(attached.payoutId).toBe(lot.id);
  expect(Number(attached.offsetAmount)).toBeGreaterThan(0);
  return { site, p, lotId: lot.id as string };
}

const ledgerLines = (reservationId: string, entryType: string) =>
  prisma.ledgerEntry.findMany({ where: { reservationId, entryType }, orderBy: { createdAt: 'asc' } });

beforeAll(async () => {
  await pinCommissionRate(0.15, 0);
});
afterAll(() => {
  stripeState.enabled = false;
});
beforeEach(() => {
  for (const group of Object.values(stub)) for (const fn of Object.values(group)) fn.mockReset();
  stub.refunds.create.mockResolvedValue({ id: `re_${randomUUID().slice(0, 8)}` });
  stub.transfers.create.mockResolvedValue({ id: `tr_t_${randomUUID().slice(0, 8)}` });
  stub.transfers.listReversals.mockResolvedValue({ data: [] });
});

describe('lot T — pénalité payée en direct', () => {
  it('ouverte en paiement, elle quitte son lot sans y revenir : jamais compensée ET payée', async () => {
    const { site, p, lotId } = await penaltyInPendingLot();
    stripeState.enabled = true;
    const intentId = `pi_pen_${randomUUID()}`;
    stub.paymentIntents.create.mockResolvedValueOnce({ id: intentId, client_secret: 'cs_t' });

    const res = await api().post(`/api/penalties/${p.id}/payment/intent`).set(auth(site.owner.token));
    expect(res.status).toBe(200);
    const fresh = await prisma.hostPenalty.findUniqueOrThrow({ where: { id: p.id } });
    // Avant le lot T : le recalcul du lot la rattachait aussitôt au lot qu'elle quittait.
    expect(fresh).toMatchObject({ payoutId: null, paymentIntentId: intentId });
    expect(fresh.paymentStartedAt).not.toBeNull();
    const lot = await prisma.payout.findUniqueOrThrow({ where: { id: lotId } });
    expect(Number(lot.penaltyAmount)).toBe(0);

    // Le lot est versé sans compenser la pénalité, puis le paiement par carte la solde.
    await connectOwner(site);
    await processPayout(lotId);
    expect(await prisma.hostPenaltyOffset.count({ where: { penaltyId: p.id } })).toBe(0);
    expect((await settlePenaltyPayment(p.id, { amountReceived: Number(p.amount) })).status).toBe('settled');
  });

  it('mode simulé : la confirmation solde une pénalité rattachée à un lot (409 avant le lot T)', async () => {
    const { site, p, lotId } = await penaltyInPendingLot();
    stripeState.enabled = false;
    const res = await api().post(`/api/penalties/${p.id}/payment/confirm`).set(auth(site.owner.token));
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('settled');
    const fresh = await prisma.hostPenalty.findUniqueOrThrow({ where: { id: p.id } });
    expect(fresh.payoutId).toBeNull();
    const lot = await prisma.payout.findUniqueOrThrow({ where: { id: lotId } });
    expect(Number(lot.penaltyAmount)).toBe(0);
  });

  it('un paiement abandonné est annulé et libéré : la pénalité redevient compensable', async () => {
    const site = await createApprovedConcierge(5);
    const p = await hostCancels(site);
    const intentId = `pi_pen_${randomUUID()}`;
    await prisma.hostPenalty.update({
      where: { id: p.id },
      data: { paymentIntentId: intentId, paymentStartedAt: new Date(Date.now() - (PENALTY_PAYMENT_ABANDON_HOURS + 1) * HOUR) },
    });
    stripeState.enabled = true;
    stub.paymentIntents.retrieve.mockImplementation(async (id: string) => ({ id, status: 'requires_payment_method', amount_received: 0 }));
    stub.paymentIntents.cancel.mockResolvedValue({});

    expect(await releaseAbandonedPenaltyPayments()).toBeGreaterThanOrEqual(1);
    expect(stub.paymentIntents.cancel).toHaveBeenCalledWith(intentId);
    expect((await prisma.hostPenalty.findUniqueOrThrow({ where: { id: p.id } })).paymentIntentId).toBeNull();
    expect(await prisma.auditLog.count({ where: { action: 'penalty.payment_released', targetId: p.id } })).toBe(1);

    // Le versement suivant la compense de nouveau.
    await paidBooking(site);
    await paidBooking(site);
    stripeState.enabled = false;
    await endServices(site.owner.userId);
    await runPayouts();
    expect((await prisma.hostPenalty.findUniqueOrThrow({ where: { id: p.id } })).payoutId).not.toBeNull();
  });

  it('un paiement récent ou abouti n’est pas libéré ; abouti, il solde la pénalité', async () => {
    const site = await createApprovedConcierge(5);
    const recent = await hostCancels(site);
    const paid = await hostCancels(site);
    const recentIntent = `pi_pen_${randomUUID()}`;
    const paidIntent = `pi_pen_${randomUUID()}`;
    await prisma.hostPenalty.update({ where: { id: recent.id }, data: { paymentIntentId: recentIntent, paymentStartedAt: new Date() } });
    await prisma.hostPenalty.update({
      where: { id: paid.id },
      data: { paymentIntentId: paidIntent, paymentStartedAt: new Date(Date.now() - 48 * HOUR) },
    });
    stripeState.enabled = true;
    stub.paymentIntents.retrieve.mockImplementation(async (id: string) =>
      id === paidIntent
        ? { id, status: 'succeeded', amount_received: Math.round(Number(paid.amount) * 100) }
        : { id, status: 'requires_payment_method', amount_received: 0 },
    );
    stub.paymentIntents.cancel.mockResolvedValue({});
    await releaseAbandonedPenaltyPayments();

    expect((await prisma.hostPenalty.findUniqueOrThrow({ where: { id: recent.id } })).paymentIntentId).toBe(recentIntent);
    expect(stub.paymentIntents.cancel).not.toHaveBeenCalledWith(recentIntent);
    expect((await prisma.hostPenalty.findUniqueOrThrow({ where: { id: paid.id } })).status).toBe('settled');
  });
});

describe('lot T — remboursements', () => {
  it('remboursée en entier pendant le dépôt, la réservation reste en cours', async () => {
    const site = await createApprovedConcierge(5);
    const b = await paidBooking(site);
    await prisma.reservation.update({ where: { id: b.id }, data: { status: 'in_progress' } });
    const res = await api().post(`/api/payments/${b.id}/refund`).set(auth(site.admin.token)).send({ reason: 'Geste commercial' });
    expect(res.status).toBe(200);
    const r = await prisma.reservation.findUniqueOrThrow({ where: { id: b.id } });
    // Avant le lot T : « annulée », check-out impossible alors que le vélo est déposé.
    expect(r).toMatchObject({ status: 'in_progress', paymentStatus: 'refunded' });
  });

  it('après une annulation, le reste se rembourse depuis les frais d’annulation', async () => {
    const site = await createApprovedConcierge(5);
    const b = await paidBooking(site);
    const load = () =>
      prisma.reservation.findUniqueOrThrow({ where: { id: b.id }, include: { commission: { include: { payout: true } } } });
    await prisma.$transaction(async (tx) =>
      recordRefund(tx, { reservation: await load(), refund: 2, rule: 'prorata', cancellation: true, description: 'Annulation tardive' }),
    );
    await prisma.$transaction(async (tx) =>
      recordRefund(tx, { reservation: await load(), refund: 2, rule: 'prorata', cancellation: false, description: 'Geste commercial' }),
    );
    const [cancel] = await ledgerLines(b.id, 'cancellation');
    expect(cancel).toBeDefined();
    const refundLines = await ledgerLines(b.id, 'refund');
    const byAccount = Object.fromEntries(refundLines.map((l) => [l.account, Number(l.amount)]));
    // Avant le lot T : commission débitée (-0,30) et frais crédités (+0,30), comptes faux.
    expect(byAccount.platform_commission).toBeUndefined();
    expect(byAccount.cancellation_fee).toBeCloseTo(-0.3, 5);
    const fees = await prisma.ledgerEntry.aggregate({ where: { reservationId: b.id, account: 'cancellation_fee' }, _sum: { amount: true } });
    expect(Number(fees._sum.amount)).toBeCloseTo(0, 5);
  });

  it('dépassement : Stripe refuse le remboursement après la reprise, la part est rendue à l’hôte', async () => {
    const site = await createApprovedConcierge(5);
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
    expect((await api().post(`/api/payments/${id}/overstay/confirm`).set(auth(cyclist.token))).status).toBe(200);
    await prisma.reservation.update({ where: { id }, data: { overstayPaymentIntentId: `pi_ovs_${randomUUID()}` } });
    // La part hôte du dépassement a déjà été versée par un lot.
    await connectOwner(site);
    const c = await prisma.commission.findFirstOrThrow({ where: { overstayReservationId: id } });
    const lot = await prisma.payout.create({
      data: {
        ownerId: site.owner.userId,
        amount: c.ownerPayoutAmount,
        commissionCount: 1,
        status: 'paid',
        reference: `PO-T-${id.slice(0, 8)}`,
        stripeTransferId: 'tr_t_ovs',
        periodStart: new Date(),
        periodEnd: new Date(),
      },
    });
    await prisma.commission.update({ where: { id: c.id }, data: { status: 'paid', payoutId: lot.id } });

    stripeState.enabled = true;
    stub.transfers.createReversal.mockResolvedValueOnce({ id: 'trr_t_ovs' });
    stub.refunds.create.mockRejectedValueOnce(new Error('charge_disputed'));
    stub.transfers.create.mockResolvedValueOnce({ id: 'tr_t_back' });
    const res = await api().post(`/api/payments/${id}/overstay/refund`).set(auth(site.admin.token)).send({ reason: 'Erreur de constat' });
    expect(res.status).toBe(502);
    // Avant le lot T : la reprise restait acquise, sans trace.
    expect(stub.transfers.create.mock.calls.at(-1)![0]).toMatchObject({ metadata: { kind: 'clawback_return', reversal_id: 'trr_t_ovs' } });
    expect(await prisma.auditLog.count({ where: { action: 'payment.clawback_returned', targetId: id } })).toBe(1);
    expect((await prisma.reservation.findUniqueOrThrow({ where: { id } })).overstayStatus).toBe('paid');
  });

  it('dépassement sans PaymentIntent connu, avec Stripe : 409, rien n’est repris', async () => {
    const site = await createApprovedConcierge(5);
    const b = await paidBooking(site);
    await prisma.reservation.update({ where: { id: b.id }, data: { overstayAmount: 3, overstayStatus: 'paid', overstayPaymentIntentId: null } });
    stripeState.enabled = true;
    const res = await api().post(`/api/payments/${b.id}/overstay/refund`).set(auth(site.admin.token)).send({ reason: 'Erreur de constat' });
    expect(res.status).toBe(409);
    expect(stub.transfers.createReversal).not.toHaveBeenCalled();
    expect(stub.refunds.create).not.toHaveBeenCalled();
  });
});

describe('lot T — versements et rapprochement', () => {
  it('un lot à 0 € se finalise sans virement Stripe', async () => {
    const site = await createApprovedConcierge(5);
    const b = await paidBooking(site);
    stripeState.enabled = false;
    await endServices(site.owner.userId);
    const [lot] = (await runPayouts()).filter((l) => l.ownerId === site.owner.userId);
    // Arbitrage « owner_first » : la part de l'hôte ramenée à zéro, le lot recalculé.
    await prisma.commission.update({ where: { reservationId: b.id }, data: { ownerPayoutAmount: 0 } });
    await prisma.payout.update({ where: { id: lot.id }, data: { amount: 0 } });
    await connectOwner(site);
    stripeState.enabled = true;
    const paid = await processPayout(lot.id);
    expect(paid.status).toBe('paid');
    expect(stub.transfers.create).not.toHaveBeenCalled();
  });

  it('rapprochement : période de pass comparée à sa facture, contestation perdue ignorée', async () => {
    const site = await createApprovedConcierge(5);
    const from = new Date(Date.now() - 1000);
    // Période de pass de 20 € payée par facture, dont Stripe dit 18 € payés.
    const cyclist = await signup('cyclist');
    const invoiceId = `in_t_${randomUUID()}`;
    const period = await prisma.reservation.create({
      data: {
        cyclistId: cyclist.userId,
        conciergeId: site.concierge.id,
        startDate: new Date(Date.UTC(2033, 0, 1)),
        endDate: new Date(Date.UTC(2033, 1, 1)),
        totalAmount: 20,
        status: 'confirmed',
        paymentStatus: 'paid',
        stripeInvoiceId: invoiceId,
        bookedHourlyRate: 2,
        bookedDailyRate: 15,
        bookedCancellationCutoffHours: 24,
        bookedCancellationFeeRate: 0,
      },
    });
    // Réservation ordinaire dont une contestation perdue est au compte `refund`.
    const b = await paidBooking(site);
    await prisma.ledgerEntry.createMany({
      data: [
        { entryType: 'refund', account: 'refund', amount: 4, reservationId: b.id, reference: `DISPUTE-dp_${randomUUID()}`, description: 'Contestation perdue', occurredAt: new Date() },
        { entryType: 'refund', account: 'platform_commission', amount: -4, reservationId: b.id, reference: 'DISPUTE-x', description: 'Contestation perdue', occurredAt: new Date() },
      ],
    });

    stripeState.enabled = true;
    stub.paymentIntents.retrieve.mockImplementation(async (id: string) => ({ id, status: 'succeeded', amount_received: 400 }));
    stub.refunds.list.mockImplementation(() => ({ async *[Symbol.asyncIterator]() {} }));
    stub.invoices.retrieve.mockImplementation(async (id: string) => ({ id, status: 'paid', amount_paid: 1800 }));
    stub.invoicePayments.list.mockResolvedValue({ data: [{ payment: { payment_intent: `pi_inv_${invoiceId}` } }] });
    stub.transfers.retrieve.mockImplementation(async (id: string) => ({ id, amount: 0 }));

    const result = await reconcileWithStripe({ from });
    expect(result.checked.passes).toBeGreaterThanOrEqual(1);
    expect(result.discrepancies.filter((d) => d.target_id === period.id)).toEqual([
      expect.objectContaining({ kind: 'pass_payment', expected: 20, actual: 18 }),
    ]);
    // Avant le lot T : « Le grand-livre compte un remboursement que Stripe n'a pas émis ».
    expect(result.discrepancies.filter((d) => d.target_id === b.id)).toEqual([]);
  });
});
