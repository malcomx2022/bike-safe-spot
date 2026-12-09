import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';

// Lot Y : argent (point global du 2026-12-08, constats M1 à M8). Un remboursement de
// l'application non écrit n'est rattrapé qu'après un délai de grâce, puis par un balayage ;
// une pénalité restée dans un lot bloqué est facturée ; un remboursement refusé par la banque
// alerte ; un paiement de dépassement abandonné est rendu ; un paiement déjà abouti n'en crée
// pas un second ; un nouvel essai de virement prend une nouvelle clé ; une facture de pass en
// retard ne raccourcit pas le pass ; un remboursement total ne pose plus « annulée » sur une
// réservation terminée. SDK Stripe simulé.
const { stripeState, stub } = vi.hoisted(() => ({
  stripeState: { enabled: false },
  stub: {
    refunds: { create: vi.fn(), list: vi.fn() },
    transfers: { create: vi.fn(), createReversal: vi.fn(), list: vi.fn(async () => ({ data: [] })), listReversals: vi.fn() },
    paymentIntents: { create: vi.fn(), retrieve: vi.fn(), cancel: vi.fn() },
    invoicePayments: { list: vi.fn() },
    accounts: { retrieve: vi.fn() },
  },
}));
vi.mock('../src/stripe.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/stripe.js')>();
  return { ...real, getStripe: () => (stripeState.enabled ? stub : null) };
});

import { api, signup, auth, createApprovedConcierge, window, pinCommissionRate, endServices } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { STRIPE_TIMEOUT_MS, STRIPE_MAX_NETWORK_RETRIES } from '../src/stripe.js';
import {
  APP_REFUND_GRACE_MS,
  syncExternalRefunds,
  recoverUnwrittenAppRefunds,
  onRefundFailed,
  refundOrphanOverstayPayment,
} from '../src/stripeSync.js';
import { runPayouts } from '../src/payouts.js';
import { invoicePenalty } from '../src/penaltyRecovery.js';
import { recordPassPeriod } from '../src/passes.js';
import { ensurePassPlans } from '../src/passPlans.js';

type Site = Awaited<ReturnType<typeof createApprovedConcierge>>;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
let day = 3700;

/** Réservation de 4 € payée (mock) avec un PaymentIntent connu. */
async function paidBooking(site: Site) {
  stripeState.enabled = false;
  const cyclist = await signup('cyclist');
  const r = await api().post('/api/reservations').set(auth(cyclist.token)).send({ concierge_id: site.concierge.id, ...window(day++) });
  expect(r.status).toBe(201);
  await api().post(`/api/payments/${r.body.id}/confirm`).set(auth(cyclist.token));
  const pi = `pi_y_${randomUUID()}`;
  await prisma.reservation.update({ where: { id: r.body.id }, data: { paymentIntentId: pi } });
  return { id: r.body.id as string, pi, cyclist };
}

const appRefund = (id: string, cents: number, pi: string, createdMsAgo: number, extra: Record<string, string> = {}) => ({
  id,
  amount: cents,
  status: 'succeeded',
  payment_intent: pi,
  created: Math.floor((Date.now() - createdMsAgo) / 1000),
  metadata: { source: 'bikeconciergerie', ...extra },
});

beforeAll(async () => {
  await pinCommissionRate(0.15, 0);
  await ensurePassPlans();
});
afterAll(() => {
  stripeState.enabled = false;
});
beforeEach(() => {
  stripeState.enabled = false;
  for (const group of Object.values(stub)) for (const fn of Object.values(group)) fn.mockReset();
  stub.refunds.create.mockResolvedValue({ id: `re_${randomUUID().slice(0, 8)}` });
  stub.transfers.listReversals.mockResolvedValue({ data: [] });
});

describe('lot Y — M1 : un remboursement de l’application n’est jamais émis deux fois', () => {
  it('les appels Stripe tiennent, nouvel essai compris, dans une transaction de 60 s', () => {
    expect(STRIPE_TIMEOUT_MS * (STRIPE_MAX_NETWORK_RETRIES + 1)).toBeLessThan(60_000);
  });

  it('un remboursement de l’application trop récent n’est pas rattrapé par le webhook', async () => {
    const site = await createApprovedConcierge(5);
    const b = await paidBooking(site);
    stripeState.enabled = true;
    stub.refunds.list.mockResolvedValue({ data: [appRefund('re_y_young', 150, b.pi, 60_000)] });
    expect(await syncExternalRefunds(b.pi)).toBe(0);
    expect(await prisma.ledgerEntry.count({ where: { reservationId: b.id, account: 'refund' } })).toBe(0);

    // Passé le délai de grâce, il est écrit.
    stub.refunds.list.mockResolvedValue({ data: [appRefund('re_y_young', 150, b.pi, APP_REFUND_GRACE_MS + 60_000)] });
    expect(await syncExternalRefunds(b.pi)).toBeCloseTo(1.5, 5);
  });

  it('le balayage écrit les remboursements de l’application perdus, une fois, et alerte', async () => {
    const site = await createApprovedConcierge(5);
    const lost = await paidBooking(site);
    const written = await paidBooking(site);
    stripeState.enabled = true;
    stub.refunds.create.mockResolvedValueOnce({ id: 're_y_written' });
    expect((await api().post(`/api/payments/${written.id}/refund`).set(auth(site.admin.token)).send({ reason: 'Geste' })).status).toBe(200);

    const old = APP_REFUND_GRACE_MS + HOUR;
    const all = [
      appRefund('re_y_lost', 200, lost.pi, old),
      appRefund('re_y_written', 400, written.pi, old),
      appRefund('re_y_recent', 100, lost.pi, 60_000),
      appRefund('re_y_orphan', 400, `pi_y_orphan_${randomUUID()}`, old, { kind: 'orphan' }),
    ];
    stub.refunds.list.mockImplementation(async (params: { payment_intent?: string }) => ({
      data: params.payment_intent ? all.filter((r) => r.payment_intent === params.payment_intent) : all,
      has_more: false,
    }));

    expect(await recoverUnwrittenAppRefunds()).toBe(1);
    const refunded = await prisma.ledgerEntry.aggregate({ where: { reservationId: lost.id, account: 'refund' }, _sum: { amount: true } });
    expect(Number(refunded._sum.amount)).toBeCloseTo(2, 5);
    const audits = await prisma.auditLog.findMany({ where: { action: 'payment.app_refund_recovered' } });
    expect(audits.filter((a) => (a.metadata as { payment_intent?: string }).payment_intent === lost.pi)).toHaveLength(1);

    // Deuxième passage : plus rien à rattraper.
    expect(await recoverUnwrittenAppRefunds()).toBe(0);
  });
});

describe('lot Y — M2 : une pénalité dans un lot bloqué est facturée', () => {
  it('un lot en échec n’empêche plus la facture : détachée, lot recalculé, une seule fois', async () => {
    const site = await createApprovedConcierge(5);
    const b = await paidBooking(site);
    expect((await api().post(`/api/reservations/${b.id}/owner-cancel`).set(auth(site.owner.token)).send({ reason: 'Fermeture' })).status).toBe(200);
    await paidBooking(site);
    await paidBooking(site);
    await endServices(site.owner.userId);
    const lot = (await runPayouts()).find((l) => l.ownerId === site.owner.userId)!;
    const p = await prisma.hostPenalty.findUniqueOrThrow({ where: { reservationId: b.id } });
    expect(p.payoutId).toBe(lot.id);
    await prisma.payout.update({ where: { id: lot.id }, data: { status: 'failed' } });

    expect(await invoicePenalty(p.id)).toBe(true);
    const after = await prisma.hostPenalty.findUniqueOrThrow({ where: { id: p.id } });
    // Facturée (mise en demeure à l'échéance) ; le lot recalculé peut encore la compenser.
    expect(after.invoicedAt).not.toBeNull();
    expect(after.dueAt).not.toBeNull();
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'penalty.invoice', targetId: p.id } });
    expect(audit.metadata).toMatchObject({ detached_from_payout: lot.id });
    expect(await invoicePenalty(p.id)).toBe(false);
  });

  it('un lot en cours de virement garde sa pénalité : pas de facture', async () => {
    const site = await createApprovedConcierge(5);
    const b = await paidBooking(site);
    await api().post(`/api/reservations/${b.id}/owner-cancel`).set(auth(site.owner.token)).send({ reason: 'Fermeture' });
    await paidBooking(site);
    await paidBooking(site);
    await endServices(site.owner.userId);
    const lot = (await runPayouts()).find((l) => l.ownerId === site.owner.userId)!;
    await prisma.payout.update({ where: { id: lot.id }, data: { status: 'processing' } });
    const p = await prisma.hostPenalty.findUniqueOrThrow({ where: { reservationId: b.id } });
    expect(await invoicePenalty(p.id)).toBe(false);
    expect((await prisma.hostPenalty.findUniqueOrThrow({ where: { id: p.id } })).payoutId).toBe(lot.id);
  });
});

describe('lot Y — M3 : remboursement refusé par la banque', () => {
  it('alerte et trace une seule fois ; un remboursement abouti est ignoré', async () => {
    const site = await createApprovedConcierge(5);
    const b = await paidBooking(site);
    const refund = { id: `re_y_failed_${randomUUID().slice(0, 6)}`, amount: 400, status: 'failed', failure_reason: 'expired_or_canceled_card', payment_intent: b.pi };
    expect(await onRefundFailed({ ...refund, status: 'succeeded' })).toBe(false);
    expect(await onRefundFailed(refund)).toBe(true);
    expect(await onRefundFailed(refund)).toBe(false);
    const audits = await prisma.auditLog.findMany({ where: { action: 'payment.refund_failed', targetId: b.id } });
    expect(audits).toHaveLength(1);
    expect(audits[0].metadata).toMatchObject({ refund_id: refund.id, amount: 4, failure_reason: 'expired_or_canceled_card' });
  });
});

describe('lot Y — M4 et M5 : paiements de trop', () => {
  /** Dépassement constaté au check-out, encore dû. */
  async function overstayDue(site: Site) {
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
    expect((await prisma.reservation.findUniqueOrThrow({ where: { id } })).overstayStatus).toBe('pending');
    return { id, cyclist };
  }

  it('M4 : un paiement de dépassement abouti après l’abandon est rendu en entier, une fois', async () => {
    const site = await createApprovedConcierge(5);
    const o = await overstayDue(site);
    const intent = { id: `pi_y_ovs_${randomUUID()}`, amount_received: 600 };
    stripeState.enabled = true;
    // Encore dû : rien n'est rendu.
    expect(await refundOrphanOverstayPayment(intent, o.id)).toBe(false);
    stripeState.enabled = false;
    expect((await api().post(`/api/reservations/${o.id}/overstay/waive`).set(auth(site.owner.token)).send({ reason: 'Geste commercial' })).status).toBe(200);

    stripeState.enabled = true;
    expect(await refundOrphanOverstayPayment(intent, o.id)).toBe(true);
    expect(await refundOrphanOverstayPayment(intent, o.id)).toBe(true);
    expect(stub.refunds.create).toHaveBeenCalledWith(
      { payment_intent: intent.id, amount: 600, metadata: { source: 'bikeconciergerie', kind: 'orphan' } },
      { idempotencyKey: `orphan_${intent.id}` },
    );
    const audits = await prisma.auditLog.findMany({ where: { action: 'payment.orphan_refund', targetId: o.id } });
    expect(audits).toHaveLength(1);
    expect(audits[0].metadata).toMatchObject({ sale: 'overstay', amount: 6 });
    expect(await prisma.commission.count({ where: { overstayReservationId: o.id } })).toBe(0);
  });

  it('M5 : un paiement de réservation déjà abouti la règle, sans en créer un second', async () => {
    const site = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const r = await api().post('/api/reservations').set(auth(cyclist.token)).send({ concierge_id: site.concierge.id, ...window(day++) });
    const pi = `pi_y_done_${randomUUID()}`;
    await prisma.reservation.update({ where: { id: r.body.id }, data: { paymentIntentId: pi } });
    stripeState.enabled = true;
    stub.paymentIntents.retrieve.mockResolvedValue({ id: pi, status: 'succeeded', client_secret: 'cs' });

    const res = await api().post(`/api/payments/${r.body.id}/intent`).set(auth(cyclist.token));
    expect(res.status).toBe(409);
    expect(res.body.error).toContain('déjà abouti');
    expect(stub.paymentIntents.create).not.toHaveBeenCalled();
    const after = await prisma.reservation.findUniqueOrThrow({ where: { id: r.body.id } });
    expect(after).toMatchObject({ paymentStatus: 'paid', status: 'confirmed' });
    expect(await prisma.commission.count({ where: { reservationId: r.body.id } })).toBe(1);
  });

  it('M5 : un paiement de dépassement déjà abouti le règle, sans en créer un second', async () => {
    const site = await createApprovedConcierge(5);
    const o = await overstayDue(site);
    const pi = `pi_y_ovs_done_${randomUUID()}`;
    await prisma.reservation.update({ where: { id: o.id }, data: { overstayPaymentIntentId: pi } });
    stripeState.enabled = true;
    stub.paymentIntents.retrieve.mockResolvedValue({ id: pi, status: 'succeeded', client_secret: 'cs' });

    const res = await api().post(`/api/payments/${o.id}/overstay/intent`).set(auth(o.cyclist.token));
    expect(res.status).toBe(409);
    expect(stub.paymentIntents.create).not.toHaveBeenCalled();
    expect((await prisma.reservation.findUniqueOrThrow({ where: { id: o.id } })).overstayStatus).toBe('paid');
    expect(await prisma.commission.count({ where: { overstayReservationId: o.id } })).toBe(1);
  });
});

describe('lot Y — M7 : facture de pass livrée en retard', () => {
  it('ne ramène pas la fin du pass en arrière', async () => {
    stripeState.enabled = false;
    const owner = await signup('owner');
    const admin = await signup('admin', { adminCode: process.env.ADMIN_SIGNUP_CODE || 'SECRET-ADMIN-CODE' });
    const site = await api().post('/api/concierges').set(auth(owner.token)).send({
      name: `LotY-${Date.now()}`, address: '1 rue du Pass', city: 'Lyon', postal_code: '69001',
      hourly_rate: 2, daily_rate: 6, monthly_rate: 24.9, capacity: 3,
    });
    await api().post(`/api/concierges/${site.body.id}/approve`).set(auth(admin.token));
    const cyclist = await signup('cyclist');
    const sub = await api().post('/api/passes').set(auth(cyclist.token)).send({ plan_code: 'monthly', concierge_id: site.body.id, immediate_start: true });
    expect(sub.status).toBe(201);
    const pass = await prisma.pass.findUniqueOrThrow({ where: { id: sub.body.pass.id } });
    const firstEnd = pass.endsAt!;
    const nextEnd = new Date(firstEnd.getTime() + 30 * DAY);

    await recordPassPeriod({ passId: pass.id, invoiceId: `in_y_next_${randomUUID()}`, amount: 24.9, periodStart: firstEnd, periodEnd: nextEnd });
    expect((await prisma.pass.findUniqueOrThrow({ where: { id: pass.id } })).endsAt).toEqual(nextEnd);

    // La facture de la première période arrive après celle de la suivante.
    await recordPassPeriod({ passId: pass.id, invoiceId: `in_y_late_${randomUUID()}`, amount: 24.9, periodStart: pass.startsAt!, periodEnd: firstEnd });
    expect((await prisma.pass.findUniqueOrThrow({ where: { id: pass.id } })).endsAt).toEqual(nextEnd);
  });
});

describe('lot Y — M8 : un remboursement total n’annule pas une réservation terminée', () => {
  it('réservation terminée remboursée en entier par un admin : reste terminée, remboursée', async () => {
    const site = await createApprovedConcierge(5);
    const b = await paidBooking(site);
    await prisma.reservation.update({ where: { id: b.id }, data: { status: 'completed' } });
    await prisma.reservation.update({ where: { id: b.id }, data: { paymentIntentId: null } });
    const res = await api().post(`/api/payments/${b.id}/refund`).set(auth(site.admin.token)).send({ reason: 'Service non conforme' });
    expect(res.status).toBe(200);
    const after = await prisma.reservation.findUniqueOrThrow({ where: { id: b.id } });
    expect(after).toMatchObject({ status: 'completed', paymentStatus: 'refunded' });
  });

  it('réservation confirmée remboursée en entier : annulée, comme avant', async () => {
    const site = await createApprovedConcierge(5);
    const b = await paidBooking(site);
    await prisma.reservation.update({ where: { id: b.id }, data: { paymentIntentId: null } });
    const res = await api().post(`/api/payments/${b.id}/refund`).set(auth(site.admin.token)).send({ reason: 'Geste' });
    expect(res.status).toBe(200);
    expect(await prisma.reservation.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject({ status: 'cancelled', paymentStatus: 'refunded' });
  });
});
