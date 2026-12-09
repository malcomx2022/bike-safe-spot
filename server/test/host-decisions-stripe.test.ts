import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';

// Branche Stripe de l'annulation par l'hôte, SDK simulé : la part déjà versée est reprise
// avant le remboursement, et un refus de reprise n'émet aucun remboursement.
const { createReversal, listReversals, refundsCreate, stripeState } = vi.hoisted(() => ({
  createReversal: vi.fn(),
  listReversals: vi.fn(async () => ({ data: [] })),
  refundsCreate: vi.fn(),
  stripeState: { enabled: false },
}));
vi.mock('../src/stripe.js', async (original) => ({
  ...(await original<typeof import('../src/stripe.js')>()),
  getStripe: () =>
    stripeState.enabled ? { transfers: { createReversal, listReversals }, refunds: { create: refundsCreate } } : null,
}));

import { api, signup, auth, createApprovedConcierge, pinCommissionRate, endServices } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { APP_REFUND_METADATA } from '../src/refunds.js';

/** Réservation de 4 € payée, part hôte (3,40 €) déjà versée par le transfert tr_host. */
async function paidOutBooking() {
  stripeState.enabled = false; // préparation en mode mock
  const { concierge, owner, admin } = await createApprovedConcierge(3);
  const cyclist = await signup('cyclist');
  const startMs = Date.now() + 30 * 3_600_000;
  const r = await api().post('/api/reservations').set(auth(cyclist.token)).send({
    concierge_id: concierge.id,
    start_date: new Date(startMs).toISOString(),
    end_date: new Date(startMs + 2 * 3_600_000).toISOString(),
  });
  await api().post(`/api/payments/${r.body.id}/confirm`).set(auth(cyclist.token));
  await endServices(owner.userId);
  const run = await api().post('/api/payouts/run').set(auth(admin.token)).send({});
  const payout = run.body.payouts.find((p: { owner_id: string }) => p.owner_id === owner.userId);
  await api().post(`/api/payouts/${payout.id}/process`).set(auth(admin.token));
  await prisma.payout.update({ where: { id: payout.id }, data: { stripeTransferId: 'tr_host' } });
  await prisma.reservation.update({ where: { id: r.body.id }, data: { paymentIntentId: 'pi_host' } });
  stripeState.enabled = true;
  return { id: r.body.id as string, owner };
}

const ownerCancel = (token: string, id: string) =>
  api().post(`/api/reservations/${id}/owner-cancel`).set(auth(token)).send({ reason: 'Dégât des eaux' });

describe('annulation par l’hôte — Stripe', () => {
  beforeAll(async () => {
    await pinCommissionRate(0.15, 0);
  });
  beforeEach(() => {
    createReversal.mockReset().mockResolvedValue({ id: 'trr_host' });
    refundsCreate.mockReset().mockResolvedValue({ id: 're_host' });
  });

  it('reprend la part versée, puis rembourse tout avec la marque de l’application', async () => {
    const b = await paidOutBooking();
    const res = await ownerCancel(b.owner.token, b.id);
    stripeState.enabled = false;

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ payment_status: 'refunded', refund_amount: 4 });
    expect(createReversal).toHaveBeenCalledWith('tr_host', expect.objectContaining({ amount: 340 }), expect.anything());
    expect(refundsCreate).toHaveBeenCalledWith(
      { payment_intent: 'pi_host', amount: 400, metadata: APP_REFUND_METADATA },
      { idempotencyKey: `refund_${b.id}_400_400` },
    );
    expect(createReversal.mock.invocationCallOrder[0]).toBeLessThan(refundsCreate.mock.invocationCallOrder[0]);
  });

  it('n’émet aucun remboursement si Stripe refuse la reprise', async () => {
    const b = await paidOutBooking();
    createReversal.mockRejectedValue(new Error('balance_insufficient'));
    const res = await ownerCancel(b.owner.token, b.id);
    stripeState.enabled = false;

    expect(res.status).toBe(409);
    expect(refundsCreate).not.toHaveBeenCalled();
    const still = await prisma.reservation.findUniqueOrThrow({ where: { id: b.id } });
    expect(still).toMatchObject({ status: 'confirmed', paymentStatus: 'paid', cancelledBy: null });
  });
});
