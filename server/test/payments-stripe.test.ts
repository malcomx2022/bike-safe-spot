import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import Stripe from 'stripe';

// Q-2 : branche Stripe réelle du parcours d'argent principal (SDK simulé). Paiement d'une
// réservation (intent, confirm, webhook signé) et virement d'un versement. Le mode mock,
// seul exercé ailleurs, ne passe par aucun de ces appels.
const { stripeState, stub } = vi.hoisted(() => ({
  stripeState: { enabled: false },
  stub: {
    paymentIntents: { create: vi.fn(), retrieve: vi.fn() },
    transfers: { create: vi.fn(), list: vi.fn(async () => ({ data: [] })) },
    // Vérification de signature réelle : remplie avec le SDK ci-dessous.
    webhooks: undefined as unknown as Stripe['webhooks'],
  },
}));
vi.mock('../src/stripe.js', () => ({ getStripe: () => (stripeState.enabled ? stub : null) }));

import { api, signup, auth, createApprovedConcierge, window, pinCommissionRate, endServices } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { env } from '../src/env.js';

const WEBHOOK_SECRET = 'whsec_test_payments';
const sdk = new Stripe('sk_test_dummy');
stub.webhooks = sdk.webhooks;

let day = 2100;

/** Réservation de 2 h à 2 €/h (4 €), impayée. */
async function pendingBooking() {
  stripeState.enabled = false;
  const site = await createApprovedConcierge(3);
  const cyclist = await signup('cyclist');
  const r = await api()
    .post('/api/reservations')
    .set(auth(cyclist.token))
    .send({ concierge_id: site.concierge.id, ...window(day++) });
  expect(r.status).toBe(201);
  stripeState.enabled = true;
  return { id: r.body.id as string, cyclist, ...site };
}

const intentFor = (token: string, id: string) => api().post(`/api/payments/${id}/intent`).set(auth(token));
const confirmFor = (token: string, id: string) => api().post(`/api/payments/${id}/confirm`).set(auth(token));
const saleOf = async (reservationId: string) => ({
  reservation: await prisma.reservation.findUniqueOrThrow({ where: { id: reservationId }, include: { commission: true } }),
  ledger: await prisma.ledgerEntry.findMany({ where: { reservationId, entryType: 'payment' } }),
});

/** Montants des lignes `gmv` : une seule écriture de vente = une seule ligne. */
const gmvLines = (rows: { account: string; amount: unknown }[]) =>
  rows.filter((r) => r.account === 'gmv').map((r) => Number(r.amount));

function signedWebhook(event: object) {
  const payload = JSON.stringify(event);
  const header = sdk.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
  return api()
    .post('/api/payments/webhook')
    .set('Content-Type', 'application/json')
    .set('Stripe-Signature', header)
    .send(payload);
}

const succeededEvent = (id: string, reservationId: string) => ({
  id,
  object: 'event',
  type: 'payment_intent.succeeded',
  data: { object: { id: `pi_${reservationId}`, object: 'payment_intent', status: 'succeeded', metadata: { reservationId } } },
});

describe('paiement d’une réservation — Stripe', () => {
  const previousSecret = env.stripeWebhookSecret;
  beforeAll(async () => {
    await pinCommissionRate(0.15, 0);
    (env as { stripeWebhookSecret: string }).stripeWebhookSecret = WEBHOOK_SECRET;
  });
  afterAll(() => {
    (env as { stripeWebhookSecret: string }).stripeWebhookSecret = previousSecret;
    stripeState.enabled = false;
  });
  beforeEach(() => {
    stub.paymentIntents.create.mockReset().mockImplementation(async (params: { metadata: { reservationId: string } }) => ({
      id: `pi_${params.metadata.reservationId}`,
      client_secret: 'pi_secret_new',
      status: 'requires_payment_method',
    }));
    stub.paymentIntents.retrieve.mockReset();
    stub.transfers.create.mockReset();
  });

  it('crée l’intent au montant calculé par le serveur, avec une clé d’idempotence', async () => {
    const b = await pendingBooking();
    const res = await intentFor(b.cyclist.token, b.id);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ mock: false, client_secret: 'pi_secret_new' });
    expect(stub.paymentIntents.create).toHaveBeenCalledTimes(1);
    const [params, options] = stub.paymentIntents.create.mock.calls[0];
    expect(params).toMatchObject({ amount: 400, currency: env.stripeCurrency, metadata: { reservationId: b.id } });
    expect(options).toEqual({ idempotencyKey: `intent_${b.id}_400` });
    expect((await saleOf(b.id)).reservation.paymentIntentId).toBe(`pi_${b.id}`);
  });

  it('réutilise un intent encore ouvert, en recrée un s’il a été annulé', async () => {
    const b = await pendingBooking();
    await intentFor(b.cyclist.token, b.id);

    stub.paymentIntents.retrieve.mockResolvedValueOnce({ id: `pi_${b.id}`, status: 'requires_payment_method', client_secret: 'pi_secret_open' });
    const reused = await intentFor(b.cyclist.token, b.id);
    expect(reused.body.client_secret).toBe('pi_secret_open');
    expect(stub.paymentIntents.create).toHaveBeenCalledTimes(1);

    stub.paymentIntents.retrieve.mockResolvedValueOnce({ id: `pi_${b.id}`, status: 'canceled' });
    await intentFor(b.cyclist.token, b.id);
    expect(stub.paymentIntents.create).toHaveBeenCalledTimes(2);
  });

  it('ne règle rien tant que Stripe ne dit pas le paiement abouti', async () => {
    const b = await pendingBooking();
    expect((await confirmFor(b.cyclist.token, b.id)).status).toBe(400); // aucun intent

    await intentFor(b.cyclist.token, b.id);
    stub.paymentIntents.retrieve.mockResolvedValue({ id: `pi_${b.id}`, status: 'processing' });
    expect((await confirmFor(b.cyclist.token, b.id)).status).toBe(402);

    const { reservation, ledger } = await saleOf(b.id);
    expect(reservation).toMatchObject({ status: 'pending', paymentStatus: 'pending', commission: null });
    expect(ledger).toHaveLength(0);
  });

  it('règle une fois le paiement abouti ; un second /confirm ne réécrit rien', async () => {
    const b = await pendingBooking();
    await intentFor(b.cyclist.token, b.id);
    stub.paymentIntents.retrieve.mockResolvedValue({ id: `pi_${b.id}`, status: 'succeeded' });

    const first = await confirmFor(b.cyclist.token, b.id);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ status: 'confirmed', payment_status: 'paid' });
    expect(stub.paymentIntents.retrieve).toHaveBeenCalledWith(`pi_${b.id}`);
    expect((await confirmFor(b.cyclist.token, b.id)).status).toBe(200);

    const { reservation, ledger } = await saleOf(b.id);
    expect(Number(reservation.commission!.commissionAmount)).toBeCloseTo(0.6);
    expect(gmvLines(ledger)).toEqual([4]);
  });

  it('webhook : refuse une signature invalide sans rien régler', async () => {
    const b = await pendingBooking();
    const res = await api()
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('Stripe-Signature', 't=1,v1=deadbeef')
      .send(JSON.stringify(succeededEvent('evt_forged', b.id)));

    expect(res.status).toBe(400);
    expect((await saleOf(b.id)).reservation.paymentStatus).toBe('pending');
  });

  it('webhook : règle la réservation une seule fois, même rejoué', async () => {
    const b = await pendingBooking();
    const event = succeededEvent(`evt_${b.id}`, b.id);

    expect((await signedWebhook(event)).status).toBe(200);
    expect((await signedWebhook(event)).status).toBe(200);

    const { reservation, ledger } = await saleOf(b.id);
    expect(reservation).toMatchObject({ status: 'confirmed', paymentStatus: 'paid' });
    expect(reservation.commission).not.toBeNull();
    expect(gmvLines(ledger)).toEqual([4]);
  });

  it('webhook : n’en ressuscite pas une réservation annulée (200, rien d’écrit)', async () => {
    const b = await pendingBooking();
    await prisma.reservation.update({ where: { id: b.id }, data: { status: 'cancelled' } });

    const res = await signedWebhook(succeededEvent(`evt_${b.id}`, b.id));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ skipped: true });
    const { reservation, ledger } = await saleOf(b.id);
    expect(reservation).toMatchObject({ status: 'cancelled', commission: null });
    expect(ledger).toHaveLength(0);
  });
});

describe('versement à l’hôte — Stripe', () => {
  beforeAll(async () => {
    await pinCommissionRate(0.15, 0);
  });
  afterAll(() => {
    stripeState.enabled = false;
  });
  beforeEach(() => {
    stub.transfers.create.mockReset();
  });

  /** Réservation payée (mock), lot généré ; Stripe activé pour le virement. */
  async function pendingPayout(connected = true) {
    const b = await pendingBooking();
    stripeState.enabled = false;
    await confirmFor(b.cyclist.token, b.id);
    if (connected) {
      await prisma.profile.update({
        where: { id: b.owner.userId },
        data: { stripeAccountId: `acct_${b.owner.userId.slice(0, 8)}`, payoutsEnabled: true },
      });
    }
    await endServices(b.owner.userId);
    const run = await api().post('/api/payouts/run').set(auth(b.admin.token)).send({});
    const payout = run.body.payouts.find((p: { owner_id: string }) => p.owner_id === b.owner.userId);
    stripeState.enabled = true;
    return { ...b, payoutId: payout.id as string };
  }
  const processAs = (token: string, id: string) => api().post(`/api/payouts/${id}/process`).set(auth(token));
  const payoutState = (id: string) =>
    prisma.payout.findUniqueOrThrow({ where: { id }, include: { commissions: true } });

  it('vire le net au compte Connect de l’hôte avec la clé payout_<id>', async () => {
    const p = await pendingPayout();
    stub.transfers.create.mockResolvedValue({ id: 'tr_ok' });

    const res = await processAs(p.admin.token, p.payoutId);
    expect(res.status).toBe(200);
    expect(stub.transfers.create).toHaveBeenCalledTimes(1);
    const [params, options] = stub.transfers.create.mock.calls[0];
    expect(params).toMatchObject({ amount: 340, destination: `acct_${p.owner.userId.slice(0, 8)}`, metadata: { payout_id: p.payoutId } });
    expect(options).toEqual({ idempotencyKey: `payout_${p.payoutId}` });

    const payout = await payoutState(p.payoutId);
    expect(payout).toMatchObject({ status: 'paid', stripeTransferId: 'tr_ok' });
    expect(payout.commissions.every((c) => c.status === 'paid')).toBe(true);
    const lines = await prisma.ledgerEntry.findMany({ where: { payoutId: p.payoutId, account: 'owner_paid' } });
    expect(lines.map((l) => Number(l.amount))).toEqual([3.4]);
  });

  it('échoue sans virer quand l’hôte n’a pas de compte de versement', async () => {
    const p = await pendingPayout(false);
    await processAs(p.admin.token, p.payoutId);

    expect(stub.transfers.create).not.toHaveBeenCalled();
    const payout = await payoutState(p.payoutId);
    expect(payout.status).toBe('failed');
    expect(payout.failureReason).toMatch(/compte de versement/);
    expect(payout.commissions.every((c) => c.status === 'pending')).toBe(true);
  });

  it('un refus de Stripe laisse le lot en échec ; le nouvel essai prend une nouvelle clé (Lot Y)', async () => {
    const p = await pendingPayout();
    stub.transfers.create.mockRejectedValueOnce(new Error('Solde insuffisant')).mockResolvedValueOnce({ id: 'tr_retry' });

    await processAs(p.admin.token, p.payoutId);
    let payout = await payoutState(p.payoutId);
    expect(payout).toMatchObject({ status: 'failed', failureReason: 'Solde insuffisant', stripeTransferId: null });
    expect(await prisma.ledgerEntry.count({ where: { payoutId: p.payoutId } })).toBe(0);

    await processAs(p.admin.token, p.payoutId);
    payout = await payoutState(p.payoutId);
    expect(payout).toMatchObject({ status: 'paid', stripeTransferId: 'tr_retry' });
    const keys = stub.transfers.create.mock.calls.map((c) => c[1].idempotencyKey);
    expect(keys).toEqual([`payout_${p.payoutId}`, `payout_${p.payoutId}_2`]);
  });

  it('un virement déjà fait n’est jamais refait : la reprise ne fait que finaliser', async () => {
    const p = await pendingPayout();
    // Virement passé, processus tombé avant la finalisation.
    await prisma.payout.update({ where: { id: p.payoutId }, data: { status: 'failed', stripeTransferId: 'tr_done' } });

    await processAs(p.admin.token, p.payoutId);
    expect(stub.transfers.create).not.toHaveBeenCalled();
    expect(await payoutState(p.payoutId)).toMatchObject({ status: 'paid', stripeTransferId: 'tr_done' });
  });
});
