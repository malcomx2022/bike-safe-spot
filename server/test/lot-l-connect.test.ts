import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import Stripe from 'stripe';

// Lot L : versements réels. Le webhook `account.updated` d'un compte connecté n'arrive que sur
// un point de réception « comptes connectés », signé par son propre secret ; et le compte est
// relu chez Stripe quand le cache dit « pas prêt » (retour d'inscription, avant un virement).
const { stripeState, stub } = vi.hoisted(() => ({
  stripeState: { enabled: false },
  stub: {
    accounts: { retrieve: vi.fn(), create: vi.fn() },
    accountLinks: { create: vi.fn() },
    transfers: { create: vi.fn(), list: vi.fn(async () => ({ data: [] })) },
    paymentIntents: { retrieve: vi.fn() },
    webhooks: undefined as unknown as Stripe['webhooks'],
  },
}));
vi.mock('../src/stripe.js', () => ({ getStripe: () => (stripeState.enabled ? stub : null) }));

import { api, signup, auth, createApprovedConcierge, window, pinCommissionRate, endServices } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { env } from '../src/env.js';
import { connectAccountReady } from '../src/connect.js';
import { assertProductionPayments } from '../src/env.js';
import { startPayoutScheduler, stopSchedulers } from '../src/scheduler.js';
import { logger } from '../src/logger.js';

const PLATFORM_SECRET = 'whsec_lot_l_platform';
const CONNECT_SECRET = 'whsec_lot_l_connect';
const sdk = new Stripe('sk_test_dummy');
stub.webhooks = sdk.webhooks;

const mutableEnv = env as unknown as Record<string, unknown>;
let day = 2600;

function signed(event: object, secret: string) {
  const payload = JSON.stringify(event);
  const header = sdk.webhooks.generateTestHeaderString({ payload, secret });
  return api()
    .post('/api/payments/webhook')
    .set('Content-Type', 'application/json')
    .set('Stripe-Signature', header)
    .send(payload);
}

const accountUpdated = (account: string, payouts_enabled: boolean, transfers = 'active') => ({
  id: `evt_${Math.random().toString(36).slice(2)}`,
  object: 'event',
  type: 'account.updated',
  account,
  data: { object: { id: account, object: 'account', payouts_enabled, capabilities: { transfers } } },
});

async function ownerWithAccount(payoutsEnabled = false) {
  const owner = await signup('owner');
  const accountId = `acct_l_${owner.userId.slice(0, 8)}`;
  await prisma.profile.update({ where: { id: owner.userId }, data: { stripeAccountId: accountId, payoutsEnabled } });
  return { owner, accountId };
}
const cached = async (userId: string) =>
  (await prisma.profile.findUniqueOrThrow({ where: { id: userId } })).payoutsEnabled;

const previous = { platform: env.stripeWebhookSecret, connect: env.stripeConnectWebhookSecret };
beforeAll(async () => {
  await pinCommissionRate(0.15, 0);
  mutableEnv.stripeWebhookSecret = PLATFORM_SECRET;
  mutableEnv.stripeConnectWebhookSecret = CONNECT_SECRET;
});
afterAll(() => {
  mutableEnv.stripeWebhookSecret = previous.platform;
  mutableEnv.stripeConnectWebhookSecret = previous.connect;
  stripeState.enabled = false;
});
beforeEach(() => {
  stripeState.enabled = true;
  for (const fn of [stub.accounts.retrieve, stub.accounts.create, stub.accountLinks.create, stub.transfers.create, stub.paymentIntents.retrieve]) {
    fn.mockReset();
  }
});

describe('lot L — webhook des comptes connectés', () => {
  it('accepte account.updated signé par le secret Connect et active le compte', async () => {
    const { owner, accountId } = await ownerWithAccount(false);
    const res = await signed(accountUpdated(accountId, true), CONNECT_SECRET);
    expect(res.status).toBe(200);
    expect(await cached(owner.userId)).toBe(true);
  });

  it('le secret de la plateforme reste accepté ; une autre signature est refusée (400)', async () => {
    const { owner, accountId } = await ownerWithAccount(false);
    expect((await signed(accountUpdated(accountId, true), PLATFORM_SECRET)).status).toBe(200);
    expect(await cached(owner.userId)).toBe(true);

    const forged = await signed(accountUpdated(accountId, false), 'whsec_attaquant');
    expect(forged.status).toBe(400);
    expect(await cached(owner.userId)).toBe(true);
  });

  it('sans capacité transfers active, le compte n’est pas prêt', async () => {
    const { owner, accountId } = await ownerWithAccount(true);
    await signed(accountUpdated(accountId, true, 'inactive'), CONNECT_SECRET);
    expect(await cached(owner.userId)).toBe(false);
    expect(connectAccountReady({ payouts_enabled: true })).toBe(true);
    expect(connectAccountReady({ payouts_enabled: false, capabilities: { transfers: 'active' } })).toBe(false);
  });

  it('ignore tout autre événement d’un compte connecté (rien n’est réglé)', async () => {
    const site = await createApprovedConcierge(3);
    const cyclist = await signup('cyclist');
    stripeState.enabled = false;
    const r = await api().post('/api/reservations').set(auth(cyclist.token)).send({ concierge_id: site.concierge.id, ...window(day++) });
    expect(r.status).toBe(201);
    stripeState.enabled = true;

    const event = {
      id: 'evt_connected_pi',
      object: 'event',
      type: 'payment_intent.succeeded',
      account: 'acct_un_hote',
      data: { object: { id: `pi_${r.body.id}`, object: 'payment_intent', status: 'succeeded', metadata: { reservationId: r.body.id } } },
    };
    const res = await signed(event, CONNECT_SECRET);
    expect(res.status).toBe(200);
    expect(res.body.ignored).toBe(true);
    const fresh = await prisma.reservation.findUniqueOrThrow({ where: { id: r.body.id } });
    expect(fresh.paymentStatus).toBe('pending');
  });
});

describe('lot L — relecture du compte chez Stripe', () => {
  it('statut : un cache « pas prêt » est relu chez Stripe et mis à jour', async () => {
    const { owner, accountId } = await ownerWithAccount(false);
    stub.accounts.retrieve.mockResolvedValue({ id: accountId, payouts_enabled: true, capabilities: { transfers: 'active' } });

    const res = await api().get('/api/payouts/connect/status').set(auth(owner.token));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ configured: true, payouts_enabled: true });
    expect(stub.accounts.retrieve).toHaveBeenCalledWith(accountId);
    expect(await cached(owner.userId)).toBe(true);

    // Prêt : plus de relecture à chaque affichage.
    await api().get('/api/payouts/connect/status').set(auth(owner.token));
    expect(stub.accounts.retrieve).toHaveBeenCalledTimes(1);
  });

  it('statut : une erreur Stripe garde le cache, jamais d’activation sans réponse', async () => {
    const { owner } = await ownerWithAccount(false);
    stub.accounts.retrieve.mockRejectedValue(new Error('Stripe indisponible'));
    const res = await api().get('/api/payouts/connect/status').set(auth(owner.token));
    expect(res.status).toBe(200);
    expect(res.body.payouts_enabled).toBe(false);
    expect(await cached(owner.userId)).toBe(false);
  });

  it('un cycliste n’a pas accès au statut (403)', async () => {
    const cyclist = await signup('cyclist');
    expect((await api().get('/api/payouts/connect/status').set(auth(cyclist.token))).status).toBe(403);
  });

  it('inscription : le compte Express demande la capacité transfers', async () => {
    const owner = await signup('owner');
    stub.accounts.create.mockResolvedValue({ id: 'acct_cree' });
    stub.accountLinks.create.mockResolvedValue({ url: 'https://connect.stripe.com/setup/x' });
    const res = await api().post('/api/payouts/connect').set(auth(owner.token));
    expect(res.status).toBe(200);
    expect(stub.accounts.create).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'express', capabilities: { transfers: { requested: true } } }),
    );
  });
});

describe('lot L — virement avec un cache périmé', () => {
  /** Réservation payée (mock), lot généré ; hôte connecté mais cache à `false`. */
  async function pendingPayout() {
    stripeState.enabled = false;
    const site = await createApprovedConcierge(3);
    const cyclist = await signup('cyclist');
    const r = await api().post('/api/reservations').set(auth(cyclist.token)).send({ concierge_id: site.concierge.id, ...window(day++) });
    await api().post(`/api/payments/${r.body.id}/confirm`).set(auth(cyclist.token));
    const accountId = `acct_l_${site.owner.userId.slice(0, 8)}`;
    await prisma.profile.update({ where: { id: site.owner.userId }, data: { stripeAccountId: accountId, payoutsEnabled: false } });
    await endServices(site.owner.userId);
    const run = await api().post('/api/payouts/run').set(auth(site.admin.token)).send({});
    const payout = run.body.payouts.find((p: { owner_id: string }) => p.owner_id === site.owner.userId);
    stripeState.enabled = true;
    return { ...site, accountId, payoutId: payout.id as string };
  }

  it('relit le compte, le trouve prêt et vire', async () => {
    const p = await pendingPayout();
    stub.accounts.retrieve.mockResolvedValue({ id: p.accountId, payouts_enabled: true, capabilities: { transfers: 'active' } });
    stub.transfers.create.mockResolvedValue({ id: 'tr_lot_l' });

    const res = await api().post(`/api/payouts/${p.payoutId}/process`).set(auth(p.admin.token));
    expect(res.status).toBe(200);
    expect(stub.transfers.create).toHaveBeenCalledTimes(1);
    const payout = await prisma.payout.findUniqueOrThrow({ where: { id: p.payoutId } });
    expect(payout).toMatchObject({ status: 'paid', stripeTransferId: 'tr_lot_l' });
    expect(await cached(p.owner.userId)).toBe(true);
  });

  it('compte toujours pas prêt chez Stripe : lot en échec, aucun virement', async () => {
    const p = await pendingPayout();
    stub.accounts.retrieve.mockResolvedValue({ id: p.accountId, payouts_enabled: false, capabilities: { transfers: 'pending' } });

    await api().post(`/api/payouts/${p.payoutId}/process`).set(auth(p.admin.token));
    expect(stub.transfers.create).not.toHaveBeenCalled();
    const payout = await prisma.payout.findUniqueOrThrow({ where: { id: p.payoutId } });
    expect(payout.status).toBe('failed');
    expect(payout.failureReason).toMatch(/pas encore activé/);
  });
});

describe('lot L — démarrage en production', () => {
  it('refuse un secret Connect qui n’est pas un secret de signature', () => {
    const base = { nodeEnv: 'production', stripeSecretKey: 'sk_live_x', allowMockPayments: false, stripeWebhookSecret: 'whsec_ok' };
    expect(() => assertProductionPayments({ ...base, stripeConnectWebhookSecret: 'sk_live_colle_par_erreur' })).toThrow(
      /STRIPE_CONNECT_WEBHOOK_SECRET/,
    );
    expect(() => assertProductionPayments({ ...base, stripeConnectWebhookSecret: 'whsec_connect' })).not.toThrow();
    expect(() => assertProductionPayments(base)).not.toThrow();
  });

  it('avertit quand les versements automatiques sont coupés en production', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const saved = { nodeEnv: env.nodeEnv, interval: env.payoutIntervalMs };
    mutableEnv.nodeEnv = 'production';
    mutableEnv.payoutIntervalMs = 0;
    try {
      startPayoutScheduler();
      expect(warn).toHaveBeenCalledWith('payouts.scheduler_disabled', expect.anything());
    } finally {
      mutableEnv.nodeEnv = saved.nodeEnv;
      mutableEnv.payoutIntervalMs = saved.interval;
      warn.mockRestore();
      await stopSchedulers();
    }
  });
});
