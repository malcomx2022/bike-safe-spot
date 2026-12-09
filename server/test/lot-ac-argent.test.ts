import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';

// Lot AC : argent. L'hôte n'est payé qu'une fois la prestation rendue (M3, sauf périodes de
// pass et dépassements) ; un paiement de pénalité qui n'est plus due, ou insuffisant, est rendu
// au lieu d'être encaissé sans écriture (M4) ; une contestation gagnée ne dégèle que ce qui est
// encore gelé (M6). M5 (renouvellement de pass ≠ relocation) : no-show.test.ts. SDK Stripe simulé.
const { stripeState, stub } = vi.hoisted(() => ({
  stripeState: { enabled: false },
  stub: {
    refunds: { create: vi.fn(), list: vi.fn(async () => ({ data: [] })) },
    transfers: { create: vi.fn(), list: vi.fn(async () => ({ data: [] })) },
    paymentIntents: { create: vi.fn(), retrieve: vi.fn(), cancel: vi.fn() },
  },
}));
vi.mock('../src/stripe.js', () => ({ getStripe: () => (stripeState.enabled ? stub : null) }));

import { api, signup, auth, createApprovedConcierge, window, pinCommissionRate, endServices } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { runPayouts } from '../src/payouts.js';
import { onPenaltyPaymentSucceeded, PENALTY_PAYMENT_ABANDON_HOURS, releaseAbandonedPenaltyPayments } from '../src/penaltyRecovery.js';
import { closeChargeback, holdForChargeback } from '../src/stripeSync.js';
import { ensurePassPlans } from '../src/passPlans.js';

type Site = Awaited<ReturnType<typeof createApprovedConcierge>>;
let day = 3900;

/** Réservation de 4 € payée (mock), à venir, avec un PaymentIntent connu : hôte 3,40. */
async function paidBooking(site: Site) {
  stripeState.enabled = false;
  const cyclist = await signup('cyclist');
  const r = await api().post('/api/reservations').set(auth(cyclist.token)).send({ concierge_id: site.concierge.id, ...window(day++) });
  expect(r.status).toBe(201);
  await api().post(`/api/payments/${r.body.id}/confirm`).set(auth(cyclist.token));
  const pi = `pi_ac_${randomUUID()}`;
  await prisma.reservation.update({ where: { id: r.body.id }, data: { paymentIntentId: pi } });
  return { id: r.body.id as string, pi, cyclist };
}

const commissionOf = (reservationId: string) => prisma.commission.findUniqueOrThrow({ where: { reservationId } });

/** Pénalité due par l'hôte : réservation payée qu'il annule lui-même. */
async function penalty(site: Site) {
  const b = await paidBooking(site);
  const res = await api().post(`/api/reservations/${b.id}/owner-cancel`).set(auth(site.owner.token)).send({ reason: 'Fermeture exceptionnelle' });
  expect(res.status).toBe(200);
  return prisma.hostPenalty.findUniqueOrThrow({ where: { reservationId: b.id } });
}

beforeAll(async () => {
  await pinCommissionRate(0.15, 0);
});

beforeEach(() => {
  stripeState.enabled = false;
  vi.clearAllMocks();
  stub.refunds.list.mockResolvedValue({ data: [] });
  stub.transfers.list.mockResolvedValue({ data: [] });
});

describe('lot AC — M3 : l’hôte est payé après la prestation', () => {
  it('une réservation à venir n’entre dans aucun lot ; une fois le créneau passé, elle est versée', async () => {
    const site = await createApprovedConcierge(5);
    const b = await paidBooking(site);
    await runPayouts();
    expect((await commissionOf(b.id)).payoutId).toBeNull();

    await endServices(site.owner.userId);
    await runPayouts();
    const c = await commissionOf(b.id);
    expect(c.payoutId).not.toBeNull();
    expect(Number((await prisma.payout.findUniqueOrThrow({ where: { id: c.payoutId! } })).amount)).toBeCloseTo(3.4, 5);
  });

  it('une sortie anticipée (terminée) ou une annulation avec frais retenus est versée sans attendre la fin du créneau', async () => {
    const site = await createApprovedConcierge(5);
    const done = await paidBooking(site);
    const cancelled = await paidBooking(site);
    await prisma.reservation.update({ where: { id: done.id }, data: { status: 'completed' } });
    await prisma.reservation.update({ where: { id: cancelled.id }, data: { status: 'cancelled' } });
    await runPayouts();
    expect((await commissionOf(done.id)).payoutId).not.toBeNull();
    expect((await commissionOf(cancelled.id)).payoutId).not.toBeNull();
  });

  it('une période de pass est versée dès son paiement (ni annulable, ni remboursable par l’application)', async () => {
    const site = await createApprovedConcierge(5);
    const b = await paidBooking(site);
    await ensurePassPlans();
    const plan = await prisma.passPlan.findFirstOrThrow();
    const pass = await prisma.pass.create({
      data: { userId: b.cyclist.userId, planId: plan.id, conciergeId: site.concierge.id, status: 'active', autoRenew: true },
    });
    await prisma.reservation.update({ where: { id: b.id }, data: { passId: pass.id } });
    await runPayouts();
    expect((await commissionOf(b.id)).payoutId).not.toBeNull();
  });
});

describe('lot AC — M4 : paiement de pénalité qui n’est plus due', () => {
  const cents = (p: { amount: unknown }) => Math.round(Number(p.amount) * 100);

  it('pénalité remise pendant le paiement : le paiement abouti est rendu en entier, tracé une fois, sans écriture', async () => {
    const site = await createApprovedConcierge(5);
    const p = await penalty(site);
    const waived = await api().post(`/api/penalties/${p.id}/waive`).set(auth(site.admin.token)).send({ reason: 'Force majeure' });
    expect(waived.status).toBe(200);
    const ledgerBefore = await prisma.ledgerEntry.count({ where: { reference: `PEN-${p.id.slice(0, 8).toUpperCase()}` } });

    stripeState.enabled = true;
    stub.refunds.create.mockResolvedValue({ id: 're_ac_waived' });
    const intent = { id: `pi_pen_${randomUUID()}`, amount_received: cents(p) };
    expect(await onPenaltyPaymentSucceeded(intent, p.id)).toBe('refunded');
    expect(await onPenaltyPaymentSucceeded(intent, p.id)).toBe('refunded'); // webhook relivré

    expect(stub.refunds.create).toHaveBeenCalledWith(
      expect.objectContaining({ payment_intent: intent.id, amount: intent.amount_received, metadata: expect.objectContaining({ kind: 'orphan' }) }),
      { idempotencyKey: `penalty_orphan_${intent.id}` },
    );
    expect(await prisma.auditLog.count({ where: { action: 'penalty.orphan_refund', targetId: p.id } })).toBe(1);
    expect(await prisma.ledgerEntry.count({ where: { reference: `PEN-${p.id.slice(0, 8).toUpperCase()}` } })).toBe(ledgerBefore);
    expect((await prisma.hostPenalty.findUniqueOrThrow({ where: { id: p.id } })).status).toBe('waived');
  });

  it('paiement inférieur au dû : rendu, la pénalité reste due et redevient payable', async () => {
    const site = await createApprovedConcierge(5);
    const p = await penalty(site);
    const intentId = `pi_pen_${randomUUID()}`;
    await prisma.hostPenalty.update({ where: { id: p.id }, data: { paymentIntentId: intentId, paymentStartedAt: new Date() } });

    stripeState.enabled = true;
    stub.refunds.create.mockResolvedValue({ id: 're_ac_short' });
    await expect(onPenaltyPaymentSucceeded({ id: intentId, amount_received: cents(p) - 1 }, p.id)).resolves.toBe('refunded');
    const fresh = await prisma.hostPenalty.findUniqueOrThrow({ where: { id: p.id } });
    expect(fresh.status).toBe('pending');
    expect(fresh.paymentIntentId).toBeNull();
    const audit = await prisma.auditLog.findFirst({ where: { action: 'penalty.orphan_refund', targetId: p.id } });
    expect(audit?.metadata).toMatchObject({ reason: 'short', payment_intent: intentId });
  });

  it('la reprise d’un paiement ouvert abouti passe par le même chemin', async () => {
    const site = await createApprovedConcierge(5);
    const p = await penalty(site);
    const intentId = `pi_pen_${randomUUID()}`;
    const old = new Date(Date.now() - (PENALTY_PAYMENT_ABANDON_HOURS + 1) * 3_600_000);
    await prisma.hostPenalty.update({ where: { id: p.id }, data: { paymentIntentId: intentId, paymentStartedAt: old } });

    stripeState.enabled = true;
    stub.paymentIntents.retrieve.mockImplementation(async (id: string) =>
      id === intentId ? { id, status: 'succeeded', amount_received: cents(p) - 50 } : { id, status: 'requires_payment_method', amount_received: 0 },
    );
    stub.refunds.create.mockResolvedValue({ id: 're_ac_release' });
    await releaseAbandonedPenaltyPayments();
    expect(stub.refunds.create).toHaveBeenCalledWith(expect.objectContaining({ payment_intent: intentId }), { idempotencyKey: `penalty_orphan_${intentId}` });
    expect((await prisma.hostPenalty.findUniqueOrThrow({ where: { id: p.id } })).paymentIntentId).toBeNull();
  });

  it('un paiement dû solde la pénalité et n’est jamais rendu', async () => {
    const site = await createApprovedConcierge(5);
    const p = await penalty(site);
    const intentId = `pi_pen_${randomUUID()}`;
    await prisma.hostPenalty.update({ where: { id: p.id }, data: { paymentIntentId: intentId, paymentStartedAt: new Date() } });

    stripeState.enabled = true;
    expect(await onPenaltyPaymentSucceeded({ id: intentId, amount_received: cents(p) }, p.id)).toBe('settled');
    expect(await onPenaltyPaymentSucceeded({ id: intentId, amount_received: cents(p) }, p.id)).toBe('settled'); // relivré
    expect(stub.refunds.create).not.toHaveBeenCalled();
    expect((await prisma.hostPenalty.findUniqueOrThrow({ where: { id: p.id } })).status).toBe('settled');
  });
});

describe('lot AC — M6 : contestation gagnée', () => {
  const dispute = (pi: string, status: string) => ({ id: `dp_ac_${randomUUID()}`, payment_intent: pi, amount: 400, status, reason: 'fraudulent' });

  it('dégèle une commission gelée ; une commission remboursée entre-temps reste remboursée', async () => {
    const site = await createApprovedConcierge(5);
    const held = await paidBooking(site);
    const d = dispute(held.pi, 'needs_response');
    await holdForChargeback(d);
    expect((await commissionOf(held.id)).status).toBe('on_hold');
    await closeChargeback({ ...d, status: 'won' });
    expect((await commissionOf(held.id)).status).toBe('pending');

    const refunded = await paidBooking(site);
    const d2 = dispute(refunded.pi, 'needs_response');
    await holdForChargeback(d2);
    await prisma.commission.update({ where: { reservationId: refunded.id }, data: { status: 'refunded' } });
    await closeChargeback({ ...d2, status: 'won' });
    expect((await commissionOf(refunded.id)).status).toBe('refunded');
  });
});
