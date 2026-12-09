import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';

// Rapprochement avec Stripe, SDK simulé : nos encaissements, remboursements et versements sont
// comparés à ce que Stripe dit avoir réellement fait. Lecture seule.
const { stripeState, intents, refunds, transfers } = vi.hoisted(() => ({
  stripeState: { enabled: false },
  intents: new Map<string, { amount_received: number; status: string }>(),
  refunds: new Map<string, { amount: number; status: string }[]>(),
  transfers: new Map<string, number>(),
}));
const missing = () => Object.assign(new Error('No such object'), { code: 'resource_missing' });
vi.mock('../src/stripe.js', async (original) => ({
  ...(await original<typeof import('../src/stripe.js')>()),
  getStripe: () =>
    stripeState.enabled
      ? {
          paymentIntents: {
            retrieve: async (id: string) => {
              const pi = intents.get(id);
              if (!pi) throw missing();
              return { id, ...pi };
            },
          },
          refunds: {
            list: ({ payment_intent }: { payment_intent: string }) => ({
              async *[Symbol.asyncIterator]() {
                yield* refunds.get(payment_intent) ?? [];
              },
            }),
          },
          transfers: {
            retrieve: async (id: string) => {
              const amount = transfers.get(id);
              if (amount === undefined) throw missing();
              return { id, amount };
            },
          },
        }
      : null,
}));

import { api, signup, auth, createApprovedConcierge, pinCommissionRate, endServices } from './helpers.js';
import { prisma } from '../src/prisma.js';

type Discrepancy = { kind: string; target_id: string; stripe_id: string; expected: number; actual: number | null };

let ctx: Awaited<ReturnType<typeof createApprovedConcierge>>;

/** Réservation de 4 € payée (mode mock), rattachée ensuite au PaymentIntent `pi`. */
async function paidBooking(pi: string) {
  const cyclist = await signup('cyclist');
  const startMs = Date.now() + 30 * 3_600_000;
  const r = await api().post('/api/reservations').set(auth(cyclist.token)).send({
    concierge_id: ctx.concierge.id,
    start_date: new Date(startMs).toISOString(),
    end_date: new Date(startMs + 2 * 3_600_000).toISOString(),
  });
  await api().post(`/api/payments/${r.body.id}/confirm`).set(auth(cyclist.token));
  await prisma.reservation.update({ where: { id: r.body.id }, data: { paymentIntentId: pi } });
  return r.body.id as string;
}

async function reconcile() {
  stripeState.enabled = true;
  const res = await api().get('/api/admin/reconciliation/stripe').set(auth(ctx.admin.token));
  stripeState.enabled = false;
  expect(res.status).toBe(200);
  return res.body as { mode: string; discrepancies: Discrepancy[]; checked: Record<string, number> };
}
const about = (body: { discrepancies: Discrepancy[] }, id: string) => body.discrepancies.filter((d) => d.target_id === id);

describe('rapprochement avec Stripe', () => {
  beforeAll(async () => {
    await pinCommissionRate(0.15, 0);
    ctx = await createApprovedConcierge(10);
  });
  afterEach(() => {
    stripeState.enabled = false;
    intents.clear();
    refunds.clear();
    transfers.clear();
  });

  it('ne signale rien quand Stripe confirme nos montants', async () => {
    const id = await paidBooking('pi_ok');
    intents.set('pi_ok', { amount_received: 400, status: 'succeeded' });
    const body = await reconcile();
    expect(body.mode).toBe('stripe');
    expect(body.checked.payments).toBeGreaterThan(0);
    expect(about(body, id)).toEqual([]);
  });

  it('signale un montant encaissé différent et un paiement non abouti', async () => {
    const a = await paidBooking('pi_short');
    const b = await paidBooking('pi_failed');
    intents.set('pi_short', { amount_received: 350, status: 'succeeded' });
    intents.set('pi_failed', { amount_received: 0, status: 'requires_payment_method' });
    const body = await reconcile();
    expect(about(body, a)).toEqual([expect.objectContaining({ kind: 'payment', expected: 4, actual: 3.5 })]);
    expect(about(body, b)).toEqual([expect.objectContaining({ kind: 'payment', expected: 4, actual: 0 })]);
  });

  it('signale un remboursement fait chez Stripe mais absent du grand-livre', async () => {
    const id = await paidBooking('pi_refund');
    intents.set('pi_refund', { amount_received: 400, status: 'succeeded' });
    refunds.set('pi_refund', [
      { amount: 100, status: 'succeeded' },
      { amount: 50, status: 'failed' }, // échoué : n'a pas quitté le compte
    ]);
    const body = await reconcile();
    expect(about(body, id)).toEqual([
      expect.objectContaining({ kind: 'refund', stripe_id: 'pi_refund', expected: 0, actual: 1 }),
    ]);
  });

  it('signale un paiement introuvable chez Stripe', async () => {
    const id = await paidBooking('pi_gone');
    const body = await reconcile();
    expect(about(body, id)).toEqual([expect.objectContaining({ kind: 'missing', stripe_id: 'pi_gone', actual: null })]);
  });

  it('compare le transfert d’un versement au net du lot', async () => {
    await paidBooking('pi_payout');
    intents.set('pi_payout', { amount_received: 400, status: 'succeeded' });
    await endServices(ctx.owner.userId);
    const run = await api().post('/api/payouts/run').set(auth(ctx.admin.token)).send({});
    const payout = run.body.payouts.find((p: { owner_id: string }) => p.owner_id === ctx.owner.userId);
    await api().post(`/api/payouts/${payout.id}/process`).set(auth(ctx.admin.token));
    const paid = await prisma.payout.update({ where: { id: payout.id }, data: { stripeTransferId: 'tr_lot' } });
    const net = Math.round(Number(paid.amount) * 100);

    transfers.set('tr_lot', net);
    expect(about(await reconcile(), payout.id)).toEqual([]);

    transfers.set('tr_lot', net - 100);
    expect(about(await reconcile(), payout.id)).toEqual([
      expect.objectContaining({ kind: 'transfer', stripe_id: 'tr_lot', actual: (net - 100) / 100 }),
    ]);
  });

  it('n’écrit rien', async () => {
    await paidBooking('pi_ro');
    const before = await prisma.ledgerEntry.count();
    await reconcile();
    expect(await prisma.ledgerEntry.count()).toBe(before);
  });

  it('sans Stripe (mode mock) : rien à rapprocher ; réservé aux admins ; dates contrôlées', async () => {
    const res = await api().get('/api/admin/reconciliation/stripe').set(auth(ctx.admin.token));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ mode: 'mock', discrepancies: [] });

    const cyclist = await signup('cyclist');
    const denied = await api().get('/api/admin/reconciliation/stripe').set(auth(cyclist.token));
    expect(denied.status).toBe(403);

    const bad = await api()
      .get('/api/admin/reconciliation/stripe?from=2026-02-01&to=2026-01-01')
      .set(auth(ctx.admin.token));
    expect(bad.status).toBe(400);
    const junk = await api().get('/api/admin/reconciliation/stripe?from=nope').set(auth(ctx.admin.token));
    expect(junk.status).toBe(400);
  });
});
