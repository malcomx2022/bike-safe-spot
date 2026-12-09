import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';

// Lot Q : intégrité de l'argent (revue du 2026-12-07). Annuler un lot pendant son virement ne
// fait plus payer deux fois ; un virement au résultat inconnu reste « en cours » et sa reprise
// le cherche chez Stripe ; une reprise de la part hôte suivie d'un remboursement refusé est
// rendue ; une contestation perdue relivrée ne reprend pas deux fois ; une contestation perdue
// après un remboursement total n'écrit rien et alerte. SDK Stripe simulé.
const { stripeState, stub } = vi.hoisted(() => ({
  stripeState: { enabled: false },
  stub: {
    refunds: { create: vi.fn(), list: vi.fn() },
    transfers: { create: vi.fn(), createReversal: vi.fn(), list: vi.fn(async () => ({ data: [] })), listReversals: vi.fn(), updateReversal: vi.fn() },
    paymentIntents: { create: vi.fn(), retrieve: vi.fn(), cancel: vi.fn() },
    accounts: { retrieve: vi.fn() },
  },
}));
vi.mock('../src/stripe.js', () => ({ getStripe: () => (stripeState.enabled ? stub : null) }));

import { api, signup, auth, createApprovedConcierge, window, pinCommissionRate, endServices } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { runPayouts, processPayout, cancelPayout, resumeStalePayouts, transferOutcomeUnknown } from '../src/payouts.js';
import { closeChargeback } from '../src/stripeSync.js';
import { acquiredAmount } from '../src/refunds.js';
import { sentEmails } from '../src/email.js';

type Site = Awaited<ReturnType<typeof createApprovedConcierge>>;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let day = 3300;

/** Réservation de 4 € payée (mock) avec un PaymentIntent connu : plateforme 0,60, hôte 3,40. */
async function paidBooking(site: Site) {
  stripeState.enabled = false;
  const cyclist = await signup('cyclist');
  const r = await api().post('/api/reservations').set(auth(cyclist.token)).send({ concierge_id: site.concierge.id, ...window(day++) });
  expect(r.status).toBe(201);
  await api().post(`/api/payments/${r.body.id}/confirm`).set(auth(cyclist.token));
  const pi = `pi_q_${randomUUID()}`;
  await prisma.reservation.update({ where: { id: r.body.id }, data: { paymentIntentId: pi } });
  return { id: r.body.id as string, pi, cyclist };
}

const commissionOf = (reservationId: string) => prisma.commission.findUniqueOrThrow({ where: { reservationId } });
const payoutOf = (id: string) => prisma.payout.findUniqueOrThrow({ where: { id }, include: { commissions: true } });
const adminRefund = (site: Site, id: string) =>
  api().post(`/api/payments/${id}/refund`).set(auth(site.admin.token)).send({ reason: 'Geste commercial' });

async function connectOwner(site: Site) {
  await prisma.profile.update({
    where: { id: site.owner.userId },
    data: { stripeAccountId: `acct_q_${site.owner.userId.slice(0, 8)}`, payoutsEnabled: true },
  });
}

/** Lot en attente pour une réservation payée de l'hôte (compte Connect prêt). */
async function pendingPayout() {
  const site = await createApprovedConcierge(5);
  const b = await paidBooking(site);
  await connectOwner(site);
  await endServices(site.owner.userId);
  await runPayouts();
  const payoutId = (await commissionOf(b.id)).payoutId!;
  return { site, b, payoutId };
}

/** Réservation dont la part hôte (3,40 €) a déjà été virée par le transfert `transferId`. */
async function paidOutBooking(transferId: string) {
  const { site, b, payoutId } = await pendingPayout();
  stripeState.enabled = true;
  stub.transfers.create.mockResolvedValueOnce({ id: transferId });
  await processPayout(payoutId);
  expect(await commissionOf(b.id)).toMatchObject({ status: 'paid' });
  return { site, b, payoutId };
}

const ledgerSum = async (reservationId: string, account: string) => {
  const agg = await prisma.ledgerEntry.aggregate({ where: { reservationId, account }, _sum: { amount: true } });
  return Number(agg._sum.amount ?? 0);
};

beforeAll(async () => {
  await pinCommissionRate(0.15, 0);
});
afterAll(() => {
  stripeState.enabled = false;
});
beforeEach(() => {
  for (const group of Object.values(stub)) for (const fn of Object.values(group)) fn.mockReset();
  stub.refunds.create.mockResolvedValue({ id: `re_${randomUUID().slice(0, 8)}` });
  stub.transfers.create.mockResolvedValue({ id: 'tr_q' });
  stub.transfers.list.mockResolvedValue({ data: [] });
  stub.transfers.listReversals.mockResolvedValue({ data: [] });
  stub.transfers.updateReversal.mockResolvedValue({});
  stub.transfers.createReversal.mockImplementation(async () => ({ id: `trr_${randomUUID().slice(0, 8)}` }));
});

describe('lot Q — annulation d’un lot et virement', () => {
  it('annuler pendant le virement est refusé (409) : le lot se finalise, aucun second versement', async () => {
    const { site, b, payoutId } = await pendingPayout();
    stripeState.enabled = true;
    let cancel: Awaited<ReturnType<typeof api>> | undefined;
    stub.transfers.create.mockImplementationOnce(async () => {
      cancel = await api().post(`/api/payouts/${payoutId}/cancel`).set(auth(site.admin.token));
      return { id: 'tr_q_live' };
    });

    const paid = await processPayout(payoutId);
    expect(cancel!.status).toBe(409);
    expect(paid).toMatchObject({ status: 'paid', stripeTransferId: 'tr_q_live' });
    expect(await commissionOf(b.id)).toMatchObject({ status: 'paid', payoutId });

    // Avant : les commissions détachées repartaient dans un nouveau lot, versé une seconde fois.
    await endServices(site.owner.userId);
    expect(await runPayouts()).toEqual([]);
    expect(stub.transfers.create).toHaveBeenCalledTimes(1);
  });

  it('annulation et virement simultanés : jamais les deux à la fois', async () => {
    for (let i = 0; i < 4; i++) {
      const { b, payoutId } = await pendingPayout();
      stripeState.enabled = true;
      stub.transfers.create.mockImplementation(async () => {
        await sleep(30);
        return { id: `tr_race_${i}` };
      });
      const [proc, cancel] = await Promise.allSettled([processPayout(payoutId), cancelPayout(payoutId)]);
      expect(proc.status).toBe('fulfilled');
      expect(cancel.status).toBe('fulfilled');
      const payout = await payoutOf(payoutId);
      const c = await commissionOf(b.id);
      if (payout.status === 'cancelled') {
        // L'annulation est passée la première : rien n'a été viré.
        expect(c).toMatchObject({ status: 'pending', payoutId: null });
        expect(stub.transfers.create).not.toHaveBeenCalled();
      } else {
        expect(payout.status).toBe('paid');
        expect(c).toMatchObject({ status: 'paid', payoutId });
      }
      stub.transfers.create.mockReset();
      await prisma.commission.updateMany({ where: { reservationId: b.id, status: 'pending' }, data: { status: 'paid' } });
    }
  });

  it('un lot dont un virement est connu ne s’annule pas', async () => {
    const { site, payoutId } = await pendingPayout();
    await prisma.payout.update({ where: { id: payoutId }, data: { status: 'failed', stripeTransferId: 'tr_q_known' } });
    const res = await api().post(`/api/payouts/${payoutId}/cancel`).set(auth(site.admin.token));
    expect(res.status).toBe(409);
    expect((await payoutOf(payoutId)).status).toBe('failed');
  });

  it('distingue un refus net d’un résultat inconnu', () => {
    expect(transferOutcomeUnknown({ type: 'StripeConnectionError' })).toBe(true);
    expect(transferOutcomeUnknown({ type: 'StripeAPIError', statusCode: 500 })).toBe(true);
    expect(transferOutcomeUnknown({ type: 'StripeInvalidRequestError', statusCode: 502 })).toBe(true);
    expect(transferOutcomeUnknown({ type: 'StripeInvalidRequestError', statusCode: 400 })).toBe(false);
    expect(transferOutcomeUnknown(new Error('Solde insuffisant'))).toBe(false);
  });

  it('virement au résultat inconnu : le lot reste en cours, puis la reprise retrouve le virement chez Stripe', async () => {
    const { site, b, payoutId } = await pendingPayout();
    stripeState.enabled = true;
    stub.transfers.create.mockRejectedValueOnce(Object.assign(new Error('socket hang up'), { type: 'StripeConnectionError' }));

    const first = await processPayout(payoutId);
    expect(first).toMatchObject({ status: 'processing', stripeTransferId: null });
    expect(first.failureReason).toMatch(/inconnu/);
    // En cours : ni annulation, ni remboursement, ni nouveau virement immédiat.
    expect((await api().post(`/api/payouts/${payoutId}/cancel`).set(auth(site.admin.token))).status).toBe(409);
    expect((await adminRefund(site, b.id)).status).toBe(409);
    expect((await api().post(`/api/payouts/${payoutId}/process`).set(auth(site.admin.token))).status).toBe(409);

    // Le virement était passé : la reprise le retrouve par son groupe et ne vire pas une seconde fois.
    await prisma.payout.update({ where: { id: payoutId }, data: { updatedAt: new Date(Date.now() - 11 * 60_000) } });
    stub.transfers.list.mockResolvedValueOnce({ data: [{ id: 'tr_q_found', amount: 340 }] });
    await processPayout(payoutId);

    expect(stub.transfers.list).toHaveBeenCalledWith({ transfer_group: `payout_${payoutId}`, limit: 1 });
    expect(stub.transfers.create).toHaveBeenCalledTimes(1);
    expect(stub.transfers.create.mock.calls[0][0]).toMatchObject({ transfer_group: `payout_${payoutId}` });
    expect(await payoutOf(payoutId)).toMatchObject({ status: 'paid', stripeTransferId: 'tr_q_found' });
    expect(await commissionOf(b.id)).toMatchObject({ status: 'paid' });
  });

  it('reprise d’un lot en cours sans virement trouvé : nouvel essai avec la même clé', async () => {
    const { payoutId } = await pendingPayout();
    stripeState.enabled = true;
    stub.transfers.create.mockRejectedValueOnce(Object.assign(new Error('Stripe 503'), { type: 'StripeAPIError', statusCode: 503 }));
    await processPayout(payoutId);
    await prisma.payout.update({ where: { id: payoutId }, data: { updatedAt: new Date(Date.now() - 11 * 60_000) } });

    stub.transfers.create.mockResolvedValueOnce({ id: 'tr_q_second' });
    await processPayout(payoutId);
    const keys = stub.transfers.create.mock.calls.map((c) => c[1].idempotencyKey);
    expect(keys).toEqual([`payout_${payoutId}`, `payout_${payoutId}`]);
    expect(await payoutOf(payoutId)).toMatchObject({ status: 'paid', stripeTransferId: 'tr_q_second' });
  });

  it('la tâche des versements reprend les lots restés en cours au-delà du délai', async () => {
    const { payoutId } = await pendingPayout();
    stripeState.enabled = true;
    await prisma.payout.update({ where: { id: payoutId }, data: { status: 'processing', updatedAt: new Date(Date.now() - 11 * 60_000) } });
    expect(await resumeStalePayouts()).toBeGreaterThanOrEqual(1);
    expect((await payoutOf(payoutId)).status).toBe('paid');
  });

  it('un virement trouvé d’un autre montant n’est ni refait ni finalisé : rapprochement manuel', async () => {
    const { payoutId } = await pendingPayout();
    stripeState.enabled = true;
    await prisma.payout.update({
      where: { id: payoutId },
      data: { status: 'processing', updatedAt: new Date(Date.now() - 11 * 60_000) },
    });
    stub.transfers.list.mockResolvedValueOnce({ data: [{ id: 'tr_q_other', amount: 999 }] });
    await processPayout(payoutId);
    expect(stub.transfers.create).not.toHaveBeenCalled();
    const payout = await payoutOf(payoutId);
    expect(payout.status).toBe('failed');
    expect(payout.failureReason).toMatch(/rapprochement manuel/);
  });
});

describe('lot Q — reprise de la part hôte', () => {
  it('remboursement refusé après la reprise : la part est rendue à l’hôte, rien n’est écrit', async () => {
    const { site, b } = await paidOutBooking('tr_q_paid1');
    stub.refunds.create.mockRejectedValueOnce(new Error('charge_disputed'));
    stub.transfers.createReversal.mockResolvedValueOnce({ id: 'trr_q_1' });
    stub.transfers.create.mockResolvedValueOnce({ id: 'tr_q_back' });

    const res = await adminRefund(site, b.id);
    expect(res.status).toBe(502);
    const back = stub.transfers.create.mock.calls.at(-1)!;
    expect(back[0]).toMatchObject({ amount: 340, destination: `acct_q_${site.owner.userId.slice(0, 8)}`, metadata: { kind: 'clawback_return', reversal_id: 'trr_q_1' } });
    expect(back[1]).toEqual({ idempotencyKey: 'clawback_return_trr_q_1' });
    expect(stub.transfers.updateReversal).toHaveBeenCalledWith('tr_q_paid1', 'trr_q_1', { metadata: { returned: 'tr_q_back' } });
    expect(await prisma.auditLog.count({ where: { action: 'payment.clawback_returned', targetId: b.id } })).toBe(1);
    expect(await commissionOf(b.id)).toMatchObject({ status: 'paid' });
    expect(await ledgerSum(b.id, 'refund')).toBe(0);
  });

  it('retour refusé par Stripe : tracé, et la reprise orpheline est réutilisée au nouvel essai', async () => {
    const { site, b } = await paidOutBooking('tr_q_paid2');
    stub.refunds.create.mockRejectedValueOnce(new Error('Stripe indisponible'));
    stub.transfers.createReversal.mockResolvedValueOnce({ id: 'trr_q_2' });
    stub.transfers.create.mockRejectedValueOnce(new Error('solde insuffisant'));
    expect((await adminRefund(site, b.id)).status).toBe(502);
    expect(await prisma.auditLog.count({ where: { action: 'payment.clawback_unreturned', targetId: b.id } })).toBe(1);

    // Nouvel essai : la reprise d'avant (même état, même montant) est retrouvée, pas refaite.
    const reversal = stub.transfers.createReversal.mock.calls[0];
    stub.transfers.listReversals.mockResolvedValueOnce({ data: [{ id: 'trr_q_2', amount: 340, metadata: reversal[1].metadata }] });
    expect((await adminRefund(site, b.id)).status).toBe(200);
    expect(stub.transfers.createReversal).toHaveBeenCalledTimes(1);
    expect(await commissionOf(b.id)).toMatchObject({ status: 'refunded' });
    const entry = await prisma.ledgerEntry.findFirstOrThrow({ where: { reservationId: b.id, account: 'refund' } });
    expect(entry.description).toContain('trr_q_2');
  });

  it('une reprise orpheline d’un autre montant est rendue avant la nouvelle', async () => {
    const { site, b } = await paidOutBooking('tr_q_paid3');
    const acquired = String(Math.round(acquiredAmount({ totalAmount: 4, commission: await commissionOf(b.id) }) * 100));
    expect(acquired).toBe('400');
    stub.transfers.listReversals.mockResolvedValueOnce({
      data: [{ id: 'trr_q_old', amount: 170, metadata: { commissionId: (await commissionOf(b.id)).id, acquired } }],
    });
    stub.transfers.create.mockResolvedValueOnce({ id: 'tr_q_back_old' });
    stub.transfers.createReversal.mockResolvedValueOnce({ id: 'trr_q_new' });

    expect((await adminRefund(site, b.id)).status).toBe(200);
    expect(stub.transfers.create.mock.calls.at(-1)![1]).toEqual({ idempotencyKey: 'clawback_return_trr_q_old' });
    expect(stub.transfers.createReversal.mock.calls[0][1]).toMatchObject({ amount: 340, metadata: { acquired: '400' } });
  });

  it('sans PaymentIntent connu, rien n’est repris (409 avant la reprise)', async () => {
    const { site, b } = await paidOutBooking('tr_q_paid4');
    await prisma.reservation.update({ where: { id: b.id }, data: { paymentIntentId: null } });
    expect((await adminRefund(site, b.id)).status).toBe(409);
    expect(stub.transfers.createReversal).not.toHaveBeenCalled();
  });
});

describe('lot Q — contestations bancaires', () => {
  const lost = (pi: string, id: string, cents: number) => ({ id, payment_intent: pi, amount: cents, status: 'lost' });

  it('contestation perdue en partie, relivrée : la part hôte n’est reprise qu’une fois', async () => {
    const { b } = await paidOutBooking('tr_q_cb1');
    await closeChargeback(lost(b.pi, 'dp_q_1', 200));
    await closeChargeback(lost(b.pi, 'dp_q_1', 200));

    expect(stub.transfers.createReversal).toHaveBeenCalledTimes(1);
    expect(await ledgerSum(b.id, 'refund')).toBeCloseTo(2, 5);
    expect(await prisma.reservation.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject({ paymentStatus: 'partially_refunded' });
  });

  it('contestation perdue après un remboursement total : rien n’est écrit, admins alertés une fois', async () => {
    const site = await createApprovedConcierge(5);
    const b = await paidBooking(site);
    stripeState.enabled = true;
    expect((await adminRefund(site, b.id)).status).toBe(200);
    const c = await commissionOf(b.id);
    expect(c.status).toBe('refunded');
    expect(acquiredAmount({ totalAmount: 4, commission: c })).toBe(0);
    const refundedBefore = await ledgerSum(b.id, 'refund');
    const mails = sentEmails.length;

    await closeChargeback(lost(b.pi, 'dp_q_2', 400));
    await closeChargeback(lost(b.pi, 'dp_q_2', 400));

    expect(await ledgerSum(b.id, 'refund')).toBe(refundedBefore);
    expect(await ledgerSum(b.id, 'owner_payable')).toBeCloseTo(0, 5);
    const audits = await prisma.auditLog.findMany({ where: { action: 'payment.chargeback_closed', targetId: b.id } });
    expect(audits).toHaveLength(1);
    expect(audits[0].metadata).toMatchObject({ dispute_id: 'dp_q_2', unbacked_amount: 4 });
    expect(sentEmails.slice(mails).some((m) => m.subject.includes('déjà remboursé'))).toBe(true);
  });
});
