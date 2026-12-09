import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';

// Lot AB : argent au résultat incertain (point global du 2026-12-09, M1, M2, E1). Une reprise
// de la part hôte n'est plus rendue quand Stripe ne dit pas si le remboursement est passé ;
// une reprise rendue ne rejoue plus sa clé ; un virement est cherché avant tout essai ; un lot
// dont un virement existe ne s'annule pas ; aucun lot n'est créé tant que Stripe a des virements
// de lots inconnus de la base (restauration). SDK Stripe simulé.
const { stripeState, stub } = vi.hoisted(() => ({
  stripeState: { enabled: false },
  stub: {
    refunds: { create: vi.fn(), list: vi.fn() },
    transfers: { create: vi.fn(), createReversal: vi.fn(), list: vi.fn(), listReversals: vi.fn(), updateReversal: vi.fn() },
    paymentIntents: { create: vi.fn(), retrieve: vi.fn(), cancel: vi.fn() },
    accounts: { retrieve: vi.fn() },
  },
}));
vi.mock('../src/stripe.js', () => ({ getStripe: () => (stripeState.enabled ? stub : null) }));

import { api, signup, auth, createApprovedConcierge, window, pinCommissionRate, endServices } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { runPayouts, processPayout } from '../src/payouts.js';
import { resolvePendingClawbacks } from '../src/stripeSync.js';
import { stripeOutcomeUnknown } from '../src/stripeErrors.js';
import { sentEmails } from '../src/email.js';

type Site = Awaited<ReturnType<typeof createApprovedConcierge>>;
let day = 3600;
/** Suffixe propre à chaque exécution : les identifiants Stripe simulés sont uniques en base. */
const run = randomUUID().slice(0, 6);

/** Réservation de 4 € payée (mock) avec un PaymentIntent connu : plateforme 0,60, hôte 3,40. */
async function paidBooking(site: Site) {
  stripeState.enabled = false;
  const cyclist = await signup('cyclist');
  const r = await api().post('/api/reservations').set(auth(cyclist.token)).send({ concierge_id: site.concierge.id, ...window(day++) });
  expect(r.status).toBe(201);
  await api().post(`/api/payments/${r.body.id}/confirm`).set(auth(cyclist.token));
  const pi = `pi_ab_${randomUUID()}`;
  await prisma.reservation.update({ where: { id: r.body.id }, data: { paymentIntentId: pi } });
  return { id: r.body.id as string, pi, cyclist };
}

const commissionOf = (reservationId: string) => prisma.commission.findUniqueOrThrow({ where: { reservationId } });
const payoutOf = (id: string) => prisma.payout.findUniqueOrThrow({ where: { id } });
const adminRefund = (site: Site, id: string) =>
  api().post(`/api/payments/${id}/refund`).set(auth(site.admin.token)).send({ reason: 'Geste commercial' });
const ledgerSum = async (reservationId: string, account: string) => {
  const agg = await prisma.ledgerEntry.aggregate({ where: { reservationId, account }, _sum: { amount: true } });
  return Number(agg._sum.amount ?? 0);
};
/** Virements « rendre la reprise à l'hôte » demandés à Stripe. */
const clawbackReturns = () => stub.transfers.create.mock.calls.filter((c) => c[0]?.metadata?.kind === 'clawback_return');
const afterGrace = () => new Date(Date.now() + 31 * 60_000);

async function pendingPayout() {
  const site = await createApprovedConcierge(5);
  const b = await paidBooking(site);
  await prisma.profile.update({
    where: { id: site.owner.userId },
    data: { stripeAccountId: `acct_ab_${site.owner.userId.slice(0, 8)}`, payoutsEnabled: true },
  });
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

beforeAll(async () => {
  await pinCommissionRate(0.15, 0);
});
afterAll(() => {
  stripeState.enabled = false;
});
beforeEach(() => {
  for (const group of Object.values(stub)) for (const fn of Object.values(group)) fn.mockReset();
  stub.refunds.create.mockResolvedValue({ id: `re_${randomUUID().slice(0, 8)}` });
  stub.refunds.list.mockResolvedValue({ data: [] });
  stub.transfers.create.mockResolvedValue({ id: 'tr_ab' });
  stub.transfers.list.mockResolvedValue({ data: [] });
  stub.transfers.listReversals.mockResolvedValue({ data: [] });
  stub.transfers.updateReversal.mockResolvedValue({});
  stub.transfers.createReversal.mockImplementation(async () => ({ id: `trr_${randomUUID().slice(0, 8)}` }));
});

describe('lot AB — erreurs Stripe au résultat inconnu', () => {
  it('classe 409 (idempotence), 429, coupure et 5xx en « inconnu », les autres 4xx en refus certain', () => {
    expect(stripeOutcomeUnknown({ type: 'StripeIdempotencyError', statusCode: 400 })).toBe(true);
    expect(stripeOutcomeUnknown({ type: 'StripeInvalidRequestError', statusCode: 409 })).toBe(true);
    expect(stripeOutcomeUnknown({ type: 'StripeRateLimitError', statusCode: 429 })).toBe(true);
    expect(stripeOutcomeUnknown({ type: 'StripeConnectionError' })).toBe(true);
    expect(stripeOutcomeUnknown({ type: 'StripeAPIError', statusCode: 500 })).toBe(true);
    expect(stripeOutcomeUnknown({ type: 'StripeInvalidRequestError', statusCode: 400 })).toBe(false);
    expect(stripeOutcomeUnknown({ type: 'StripeCardError', statusCode: 402 })).toBe(false);
    expect(stripeOutcomeUnknown(new Error('erreur locale'))).toBe(false);
    expect(stripeOutcomeUnknown(null)).toBe(false);
  });
});

describe('lot AB — reprise de la part hôte et remboursement au résultat inconnu (M1)', () => {
  it('la reprise est gardée (pas rendue), puis le nouvel essai la réutilise avec le même remboursement', async () => {
    const { site, b } = await paidOutBooking('tr_ab_paid1');
    stub.transfers.createReversal.mockResolvedValueOnce({ id: `trr_ab_1_${run}` });
    stub.refunds.create.mockRejectedValueOnce(Object.assign(new Error('timeout'), { type: 'StripeConnectionError' }));

    const res = await adminRefund(site, b.id);
    expect(res.status).toBe(502);
    expect(res.body.error).toMatch(/inconnu/);
    // Avant : la reprise était rendue à l'hôte alors que le cycliste avait peut-être été remboursé.
    expect(clawbackReturns()).toHaveLength(0);
    const row = await prisma.pendingClawback.findUniqueOrThrow({ where: { reversalId: `trr_ab_1_${run}` } });
    expect(row).toMatchObject({ status: 'pending', reservationId: b.id, transferId: 'tr_ab_paid1', sale: 'booking' });
    expect(Number(row.amount)).toBe(3.4);
    expect(await prisma.auditLog.count({ where: { action: 'payment.clawback_kept', targetId: b.id } })).toBe(1);
    expect(await ledgerSum(b.id, 'refund')).toBe(0);

    // Nouvel essai : même état ⇒ même reprise retrouvée, même clé de remboursement.
    const first = stub.refunds.create.mock.calls[0];
    stub.transfers.listReversals.mockResolvedValueOnce({
      data: [{ id: `trr_ab_1_${run}`, amount: 340, metadata: stub.transfers.createReversal.mock.calls[0][1].metadata }],
    });
    expect((await adminRefund(site, b.id)).status).toBe(200);
    expect(stub.transfers.createReversal).toHaveBeenCalledTimes(1);
    expect(stub.refunds.create.mock.calls[1][1]).toEqual(first[1]);
    expect(await commissionOf(b.id)).toMatchObject({ status: 'refunded' });

    // Le passage de la tâche constate qu'un remboursement écrit l'a prise.
    await resolvePendingClawbacks(afterGrace());
    expect(await prisma.pendingClawback.findUniqueOrThrow({ where: { reversalId: `trr_ab_1_${run}` } })).toMatchObject({ status: 'used' });
    expect(clawbackReturns().filter((c) => c[0].metadata.reversal_id === `trr_ab_1_${run}`)).toHaveLength(0);
  });

  it('sans nouvel essai ni remboursement chez Stripe : la tâche rend la reprise à l’hôte après le délai', async () => {
    const { site, b } = await paidOutBooking('tr_ab_paid2');
    stub.transfers.createReversal.mockResolvedValueOnce({ id: `trr_ab_2_${run}` });
    stub.refunds.create.mockRejectedValueOnce(Object.assign(new Error('Keys for idempotent requests…'), { type: 'StripeIdempotencyError', statusCode: 409 }));
    expect((await adminRefund(site, b.id)).status).toBe(502);

    // Avant le délai de grâce : rien n'est tranché.
    await resolvePendingClawbacks(new Date());
    expect(await prisma.pendingClawback.findUniqueOrThrow({ where: { reversalId: `trr_ab_2_${run}` } })).toMatchObject({ status: 'pending' });

    stub.transfers.listReversals.mockResolvedValue({ data: [{ id: `trr_ab_2_${run}`, amount: 340, metadata: {} }] });
    stub.transfers.create.mockResolvedValueOnce({ id: 'tr_ab_back2' });
    await resolvePendingClawbacks(afterGrace());
    expect(await prisma.pendingClawback.findUniqueOrThrow({ where: { reversalId: `trr_ab_2_${run}` } })).toMatchObject({ status: 'returned' });
    const back = clawbackReturns().find((c) => c[0].metadata.reversal_id === `trr_ab_2_${run}`)!;
    expect(back[0]).toMatchObject({ amount: 340, destination: `acct_ab_${site.owner.userId.slice(0, 8)}` });
    expect(stub.transfers.updateReversal).toHaveBeenCalledWith('tr_ab_paid2', `trr_ab_2_${run}`, { metadata: { returned: 'tr_ab_back2' } });
    expect(await prisma.auditLog.count({ where: { action: 'payment.clawback_returned', targetId: b.id } })).toBe(1);
    expect(await commissionOf(b.id)).toMatchObject({ status: 'paid' });
  });

  it('un remboursement de l’application existe chez Stripe sans être écrit : la reprise reste gardée', async () => {
    const { site, b } = await paidOutBooking('tr_ab_paid3');
    stub.transfers.createReversal.mockResolvedValueOnce({ id: `trr_ab_3_${run}` });
    stub.refunds.create.mockRejectedValueOnce(Object.assign(new Error('Bad gateway'), { type: 'StripeAPIError', statusCode: 502 }));
    expect((await adminRefund(site, b.id)).status).toBe(502);

    stub.transfers.listReversals.mockResolvedValue({ data: [{ id: `trr_ab_3_${run}`, amount: 340, metadata: {} }] });
    stub.refunds.list.mockImplementation(async ({ payment_intent }: { payment_intent: string }) => ({
      data: payment_intent === b.pi ? [{ id: 're_ab_3', amount: 400, status: 'succeeded', metadata: { source: 'bikeconciergerie' } }] : [],
    }));
    await resolvePendingClawbacks(afterGrace());
    expect(await prisma.pendingClawback.findUniqueOrThrow({ where: { reversalId: `trr_ab_3_${run}` } })).toMatchObject({ status: 'pending' });
    expect(clawbackReturns().filter((c) => c[0].metadata.reversal_id === `trr_ab_3_${run}`)).toHaveLength(0);
  });

  it('un refus certain rend toujours la reprise tout de suite (Lot Q), sans rien inscrire', async () => {
    const { site, b } = await paidOutBooking('tr_ab_paid4');
    stub.transfers.createReversal.mockResolvedValueOnce({ id: `trr_ab_4_${run}` });
    stub.refunds.create.mockRejectedValueOnce(Object.assign(new Error('charge_disputed'), { type: 'StripeInvalidRequestError', statusCode: 400 }));
    expect((await adminRefund(site, b.id)).status).toBe(502);
    expect(clawbackReturns().filter((c) => c[0].metadata.reversal_id === `trr_ab_4_${run}`)).toHaveLength(1);
    expect(await prisma.pendingClawback.count({ where: { reversalId: `trr_ab_4_${run}` } })).toBe(0);
  });

  it('une reprise déjà rendue ne rejoue pas sa clé : la nouvelle en prend une autre', async () => {
    const { site, b } = await paidOutBooking('tr_ab_paid5');
    const c = await commissionOf(b.id);
    stub.transfers.listReversals.mockResolvedValueOnce({
      data: [{ id: `trr_ab_old_${run}`, amount: 340, metadata: { commissionId: c.id, acquired: '400', returned: 'tr_ab_back_old' } }],
    });
    expect((await adminRefund(site, b.id)).status).toBe(200);
    // Avant : clé `clawback_<c>_400_340`, celle de la reprise rendue — Stripe la renvoyait pendant 24 h.
    expect(stub.transfers.createReversal.mock.calls[0][2]).toEqual({ idempotencyKey: `clawback_${c.id}_400_340_r1` });
  });
});

describe('lot AB — virements : jamais deux pour un lot (M2)', () => {
  it('un virement déjà fait pour le lot est retrouvé avant tout essai, même pour un lot en attente', async () => {
    const { b, payoutId } = await pendingPayout();
    stripeState.enabled = true;
    stub.transfers.list.mockResolvedValue({ data: [{ id: 'tr_ab_found', amount: 340 }] });
    const paid = await processPayout(payoutId);
    expect(paid).toMatchObject({ status: 'paid', stripeTransferId: 'tr_ab_found' });
    expect(stub.transfers.create).not.toHaveBeenCalled();
    expect(await commissionOf(b.id)).toMatchObject({ status: 'paid' });
  });

  it('409 « clé en usage » au virement : le lot reste en cours (jamais « échoué » puis relancé)', async () => {
    const { site, payoutId } = await pendingPayout();
    stripeState.enabled = true;
    stub.transfers.create.mockRejectedValueOnce(
      Object.assign(new Error('There is currently another in-progress request using this Idempotent Key'), { type: 'StripeIdempotencyError', statusCode: 409 }),
    );
    await processPayout(payoutId);
    expect(await payoutOf(payoutId)).toMatchObject({ status: 'processing' });
    expect((await api().post(`/api/payouts/${payoutId}/retry`).set(auth(site.admin.token))).status).toBe(400);
    expect(stub.transfers.create).toHaveBeenCalledTimes(1);
  });

  it('un lot échoué dont le virement existe avec un autre montant n’est jamais reviré', async () => {
    const { payoutId } = await pendingPayout();
    stripeState.enabled = true;
    await prisma.payout.update({ where: { id: payoutId }, data: { status: 'failed', failureReason: 'test' } });
    stub.transfers.list.mockResolvedValue({ data: [{ id: 'tr_ab_other', amount: 999 }] });
    await processPayout(payoutId);
    await processPayout(payoutId);
    expect(stub.transfers.create).not.toHaveBeenCalled();
    expect(await payoutOf(payoutId)).toMatchObject({ status: 'failed' });
  });

  it('un lot dont Stripe connaît un virement ne s’annule pas (409), ses commissions restent attachées', async () => {
    const { site, b, payoutId } = await pendingPayout();
    stripeState.enabled = true;
    await prisma.payout.update({ where: { id: payoutId }, data: { status: 'failed' } });
    stub.transfers.list.mockResolvedValue({ data: [{ id: 'tr_ab_hidden', amount: 340 }] });
    const res = await api().post(`/api/payouts/${payoutId}/cancel`).set(auth(site.admin.token));
    expect(res.status).toBe(409);
    expect(await payoutOf(payoutId)).toMatchObject({ status: 'failed' });
    expect(await commissionOf(b.id)).toMatchObject({ payoutId });
  });

  it('Stripe injoignable : l’annulation est refusée (502) plutôt que faite à l’aveugle', async () => {
    const { site, payoutId } = await pendingPayout();
    stripeState.enabled = true;
    stub.transfers.list.mockRejectedValue(new Error('ECONNRESET'));
    const res = await api().post(`/api/payouts/${payoutId}/cancel`).set(auth(site.admin.token));
    expect(res.status).toBe(502);
    expect(await payoutOf(payoutId)).toMatchObject({ status: 'pending' });
  });
});

describe('lot AB — virements inconnus de la base (restauration, E1)', () => {
  it('aucun nouveau lot tant qu’un virement inconnu n’est pas reconnu ; alerte une fois ; reconnaissance tracée', async () => {
    const site = await createApprovedConcierge(5);
    const b = await paidBooking(site);
    await prisma.profile.update({
      where: { id: site.owner.userId },
      data: { stripeAccountId: `acct_ab_${site.owner.userId.slice(0, 8)}`, payoutsEnabled: true },
    });
    stripeState.enabled = true;
    const lost = { id: `tr_ab_lost_${randomUUID().slice(0, 6)}`, amount: 1234, created: 1_765_000_000, metadata: { payout_id: randomUUID(), reference: 'PAY-PERDU' } };
    const known = await prisma.payout.findFirst({ where: { stripeTransferId: { not: null } }, select: { id: true } });
    stub.transfers.list.mockResolvedValue({
      data: [lost, ...(known ? [{ id: 'tr_ab_known', amount: 1, created: 1_765_000_000, metadata: { payout_id: known.id } }] : [])],
    });
    const mailsBefore = sentEmails.length;
    // Une alerte par jour : une exécution précédente sur la même base l'a peut-être déjà envoyée.
    const alertedToday = await prisma.auditLog.count({
      where: { action: 'payout.unknown_transfers', createdAt: { gte: new Date(Date.now() - 24 * 3600_000) } },
    });

    await expect(runPayouts()).rejects.toMatchObject({ status: 409 });
    await endServices(site.owner.userId);
    const res = await api().post('/api/payouts/run').set(auth(site.admin.token)).send({});
    expect(res.status).toBe(409);
    expect(await commissionOf(b.id)).toMatchObject({ payoutId: null });
    const alerts = sentEmails.slice(mailsBefore).filter((m) => m.subject.includes('virements Stripe inconnus'));
    if (alertedToday === 0) expect(alerts.length).toBeGreaterThan(0);
    expect(new Set(alerts.map((m) => m.to)).size).toBe(alerts.length); // une fois par admin, pas à chaque passage

    const cyclist = await signup('cyclist');
    expect((await api().get('/api/payouts/unknown-transfers').set(auth(cyclist.token))).status).toBe(403);
    const list = await api().get('/api/payouts/unknown-transfers').set(auth(site.admin.token));
    expect(list.status).toBe(200);
    expect(list.body.transfers.map((t: { id: string }) => t.id)).toEqual([lost.id]);
    expect(list.body.transfers[0]).toMatchObject({ payout_ref: 'PAY-PERDU', amount: 12.34 });

    const url = (id: string) => `/api/payouts/unknown-transfers/${id}/acknowledge`;
    expect((await api().post(url('tr_absent')).set(auth(site.admin.token)).send({ note: 'Rapproché' })).status).toBe(404);
    expect((await api().post(url(lost.id)).set(auth(site.admin.token)).send({ note: '' })).status).toBe(400);
    expect((await api().post(url(lost.id)).set(auth(cyclist.token)).send({ note: 'Rapproché' })).status).toBe(403);
    const ack = await api().post(url(lost.id)).set(auth(site.admin.token)).send({ note: 'Rapproché : commissions de PAY-PERDU vérifiées' });
    expect(ack.status).toBe(200);
    expect(await prisma.auditLog.count({ where: { action: 'payout.transfer_acknowledge', actorId: site.admin.userId } })).toBe(1);

    await endServices(site.owner.userId);
    const created = await runPayouts();
    expect(created.length).toBeGreaterThan(0);
    expect((await commissionOf(b.id)).payoutId).not.toBeNull();
  });
});
