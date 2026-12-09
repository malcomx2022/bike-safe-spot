import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';

// Lot AG : argent (point global du 2026-12-09, suite). M1 : une réservation payée ne s'annule plus
// par le cycliste au-delà de 15 min après son début ; M2 : une reprise de la part hôte au résultat
// inconnu n'est jamais prise pour un refus ; M3 : une reprise déjà rendue n'est ni réutilisée, ni
// rendue une seconde fois. SDK Stripe simulé.
const { stripeState, stub } = vi.hoisted(() => ({
  stripeState: { enabled: false },
  stub: {
    refunds: { create: vi.fn(), list: vi.fn() },
    transfers: { create: vi.fn(), createReversal: vi.fn(), list: vi.fn(), listReversals: vi.fn(), updateReversal: vi.fn() },
  },
}));
vi.mock('../src/stripe.js', () => ({ getStripe: () => (stripeState.enabled ? stub : null) }));

import { api, signup, auth, createApprovedConcierge, window, pinCommissionRate, endServices } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { runPayouts, processPayout } from '../src/payouts.js';
import { clawbackOwnerShare, returnClawback, CLAWBACK_OUTCOME_UNKNOWN_MESSAGE } from '../src/refunds.js';
import { syncExternalRefunds } from '../src/stripeSync.js';
import { CYCLIST_CANCEL_CLOSED_MESSAGE } from '../src/routes/reservations.js';

type Site = Awaited<ReturnType<typeof createApprovedConcierge>>;
let day = 4100;

/** Réservation de 4 € payée (mock), à venir : plateforme 0,60, hôte 3,40. */
async function paidBooking(site: Site) {
  stripeState.enabled = false;
  const cyclist = await signup('cyclist');
  const r = await api().post('/api/reservations').set(auth(cyclist.token)).send({ concierge_id: site.concierge.id, ...window(day++) });
  expect(r.status).toBe(201);
  await api().post(`/api/payments/${r.body.id}/confirm`).set(auth(cyclist.token));
  return { id: r.body.id as string, cyclist };
}

/** Recule le créneau : il a commencé il y a `minutes` minutes et dure encore une heure. */
async function startedMinutesAgo(id: string, minutes: number) {
  const start = new Date(Date.now() - minutes * 60_000);
  await prisma.reservation.update({ where: { id }, data: { startDate: start, endDate: new Date(Date.now() + 3600_000) } });
}

const stripeError = (type: string, statusCode?: number) => Object.assign(new Error(type), { type, statusCode });

beforeAll(async () => {
  await pinCommissionRate(0.15, 0);
});
afterAll(() => {
  stripeState.enabled = false;
});
beforeEach(() => {
  stripeState.enabled = false;
  for (const group of Object.values(stub)) for (const fn of Object.values(group)) fn.mockReset();
  stub.refunds.create.mockImplementation(async () => ({ id: `re_${randomUUID().slice(0, 8)}` }));
  stub.refunds.list.mockResolvedValue({ data: [] });
  stub.transfers.create.mockImplementation(async () => ({ id: `tr_${randomUUID().slice(0, 8)}` }));
  stub.transfers.list.mockResolvedValue({ data: [] });
  stub.transfers.listReversals.mockResolvedValue({ data: [] });
  stub.transfers.updateReversal.mockResolvedValue({});
  stub.transfers.createReversal.mockImplementation(async () => ({ id: `trr_${randomUUID().slice(0, 8)}` }));
});

describe('lot AG — M1 : pas d’annulation par le cycliste après le début du créneau', () => {
  it('au-delà de 15 minutes après le début, une réservation payée ne s’annule plus (409) : rien n’est remboursé', async () => {
    const site = await createApprovedConcierge(5);
    const b = await paidBooking(site);
    await startedMinutesAgo(b.id, 30);

    const res = await api().post(`/api/reservations/${b.id}/cancel`).set(auth(b.cyclist.token));
    expect(res.status).toBe(409);
    expect(res.body.error).toBe(CYCLIST_CANCEL_CLOSED_MESSAGE);
    const r = await prisma.reservation.findUniqueOrThrow({ where: { id: b.id } });
    expect(r).toMatchObject({ status: 'confirmed', paymentStatus: 'paid' });
    expect(await prisma.ledgerEntry.count({ where: { reservationId: b.id, account: 'refund' } })).toBe(0);
  });

  it('dans la tolérance de 15 minutes, l’annulation reste possible', async () => {
    const site = await createApprovedConcierge(5);
    const b = await paidBooking(site);
    await startedMinutesAgo(b.id, 10);
    const res = await api().post(`/api/reservations/${b.id}/cancel`).set(auth(b.cyclist.token));
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('cancelled');
  });

  it('un admin garde la main ; une réservation impayée s’annule toujours', async () => {
    const site = await createApprovedConcierge(5);
    const b = await paidBooking(site);
    await startedMinutesAgo(b.id, 60);
    const byAdmin = await api().post(`/api/reservations/${b.id}/cancel`).set(auth(site.admin.token));
    expect(byAdmin.status).toBe(200);

    const cyclist = await signup('cyclist');
    const unpaid = await api().post('/api/reservations').set(auth(cyclist.token)).send({ concierge_id: site.concierge.id, ...window(day++) });
    await startedMinutesAgo(unpaid.body.id, 60);
    const res = await api().post(`/api/reservations/${unpaid.body.id}/cancel`).set(auth(cyclist.token));
    expect(res.status).toBe(200);
    expect(res.body.refund_amount).toBe(0);
  });
});

// 4 € payés, commission 15 % : hôte 3,40 € versés par le transfert tr_ag ; on en reprend 1,70.
const sold = {
  id: 'res_ag',
  totalAmount: 4,
  commission: {
    id: 'c_ag',
    ownerId: 'owner_ag',
    status: 'paid',
    platformAmount: 0.6,
    ownerPayoutAmount: 3.4,
    payout: { status: 'paid', stripeTransferId: 'tr_ag' },
  },
};
const sameState = { commissionId: 'c_ag', acquired: '400' };

describe('lot AG — M2 : reprise de la part hôte au résultat inconnu', () => {
  beforeEach(() => {
    stripeState.enabled = true;
  });

  it('un refus certain (4xx) reste un refus (409)', async () => {
    stub.transfers.createReversal.mockRejectedValue(stripeError('StripeInvalidRequestError', 400));
    await expect(clawbackOwnerShare(sold, 2, 'prorata')).rejects.toMatchObject({ status: 409 });
  });

  it('délai dépassé mais reprise faite : elle est retrouvée et sert, sans seconde reprise', async () => {
    stub.transfers.createReversal.mockRejectedValue(stripeError('StripeConnectionError'));
    stub.transfers.listReversals
      .mockResolvedValueOnce({ data: [] })
      .mockResolvedValueOnce({ data: [{ id: 'trr_late', amount: 170, metadata: sameState }] });
    expect(await clawbackOwnerShare(sold, 2, 'prorata')).toBe('trr_late');
    expect(stub.transfers.createReversal).toHaveBeenCalledTimes(1);
  });

  it('résultat inconnu et reprise introuvable : 502 « réessayez », jamais « refusée »', async () => {
    stub.transfers.createReversal.mockRejectedValue(stripeError('StripeAPIError', 500));
    const attempt = clawbackOwnerShare(sold, 2, 'prorata');
    await expect(attempt).rejects.toMatchObject({ status: 502, message: CLAWBACK_OUTCOME_UNKNOWN_MESSAGE });
  });

  it('remboursement fait dans Stripe, reprise sans réponse : rien n’est écrit « reprise refusée », le webhook sera rejoué', async () => {
    const site = await createApprovedConcierge(5);
    const b = await paidBooking(site);
    await prisma.profile.update({
      where: { id: site.owner.userId },
      data: { stripeAccountId: `acct_ag_${site.owner.userId.slice(0, 8)}`, payoutsEnabled: true },
    });
    await endServices(site.owner.userId);
    await runPayouts();
    const commission = await prisma.commission.findUniqueOrThrow({ where: { reservationId: b.id } });
    stripeState.enabled = true;
    stub.transfers.create.mockResolvedValueOnce({ id: `tr_ag_${b.id.slice(0, 8)}` });
    await processPayout(commission.payoutId!);
    const pi = `pi_ag_${randomUUID()}`;
    await prisma.reservation.update({ where: { id: b.id }, data: { paymentIntentId: pi } });

    stub.refunds.list.mockResolvedValue({ data: [{ id: `re_ext_${b.id.slice(0, 8)}`, amount: 200, status: 'succeeded', metadata: {} }] });
    stub.transfers.createReversal.mockRejectedValue(stripeError('StripeConnectionError'));
    await expect(syncExternalRefunds(pi)).rejects.toMatchObject({ status: 502 });
    expect(await prisma.ledgerEntry.count({ where: { reservationId: b.id, account: 'refund' } })).toBe(0);
    expect(
      await prisma.auditLog.count({ where: { action: 'payment.external_refund', targetId: b.id } }),
    ).toBe(0);

    // Stripe relivre : la reprise répond cette fois, le remboursement est écrit avec elle.
    stub.transfers.createReversal.mockResolvedValue({ id: `trr_ag_${b.id.slice(0, 8)}` });
    expect(await syncExternalRefunds(pi)).toBe(2);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'payment.external_refund', targetId: b.id } });
    expect(audit.metadata).toMatchObject({ clawback_failed: false });
  });
});

describe('lot AG — M3 : une reprise déjà rendue n’est ni réutilisée, ni rendue deux fois', () => {
  beforeEach(() => {
    stripeState.enabled = true;
  });

  it('marquage tombé après le virement de retour : la reprise n’est pas réutilisée, une nouvelle est faite', async () => {
    stub.transfers.listReversals.mockResolvedValue({ data: [{ id: 'trr_back', amount: 170, metadata: sameState }] });
    stub.transfers.list.mockImplementation(async (args: { transfer_group?: string }) =>
      args.transfer_group === 'clawback_return_trr_back' ? { data: [{ id: 'tr_return' }] } : { data: [] },
    );
    stub.transfers.createReversal.mockResolvedValue({ id: 'trr_new' });

    expect(await clawbackOwnerShare(sold, 2, 'prorata')).toBe('trr_new');
    // La reprise rendue est marquée au passage, et la nouvelle a sa propre clé.
    expect(stub.transfers.updateReversal).toHaveBeenCalledWith('tr_ag', 'trr_back', { metadata: { returned: 'tr_return' } });
    expect(stub.transfers.createReversal.mock.calls[0][2].idempotencyKey).toBe('clawback_c_ag_400_170_r1');
    expect(stub.transfers.create).not.toHaveBeenCalled();
  });

  it('rendre une reprise déjà rendue ne fait aucun second virement', async () => {
    stub.transfers.list.mockResolvedValue({ data: [{ id: 'tr_return_old' }] });
    const id = await returnClawback({ transferId: 'tr_ag', id: 'trr_old', amount: 170, ownerId: randomUUID() });
    expect(id).toBe('tr_return_old');
    expect(stub.transfers.create).not.toHaveBeenCalled();
  });

  it('le virement de retour porte le groupe de sa reprise ; un marquage qui échoue ne le fait pas compter comme perdu', async () => {
    const site = await createApprovedConcierge(1);
    await prisma.profile.update({ where: { id: site.owner.userId }, data: { stripeAccountId: 'acct_ag_ret' } });
    stub.transfers.create.mockResolvedValue({ id: 'tr_return_new' });
    stub.transfers.updateReversal.mockRejectedValue(stripeError('StripeConnectionError'));

    const id = await returnClawback({ transferId: 'tr_ag', id: 'trr_x', amount: 170, ownerId: site.owner.userId });
    expect(id).toBe('tr_return_new');
    expect(stub.transfers.create).toHaveBeenCalledWith(
      expect.objectContaining({ transfer_group: 'clawback_return_trr_x', amount: 170 }),
      { idempotencyKey: 'clawback_return_trr_x' },
    );
  });
});
