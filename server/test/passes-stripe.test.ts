import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import type Stripe from 'stripe';

// B3 — branche Stripe des pass, SDK simulé ; désactivé pendant la mise en place.
const { stripeState, stub } = vi.hoisted(() => ({
  stripeState: { enabled: false },
  stub: {
    customers: { create: vi.fn() },
    products: { retrieve: vi.fn(), create: vi.fn() },
    subscriptions: { create: vi.fn(), update: vi.fn(), cancel: vi.fn() },
  },
}));
vi.mock('../src/stripe.js', () => ({ getStripe: () => (stripeState.enabled ? stub : null) }));

import { api, signup, auth, ADMIN_CODE } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { ensurePassPlans } from '../src/passPlans.js';
import { startPass, onInvoicePaid, onInvoicePaymentFailed, onSubscriptionDeleted, cancelPass } from '../src/passes.js';

async function setup(capacity = 5) {
  stripeState.enabled = false;
  const admin = await signup('admin', { adminCode: ADMIN_CODE });
  const owner = await signup('owner');
  const c = await api().post('/api/concierges').set(auth(owner.token)).send({
    name: `Stripe-${Date.now()}`, address: '2 rue du Pass', city: 'Lyon', postal_code: '69001',
    hourly_rate: 2, daily_rate: 6, monthly_rate: 24.9, capacity,
  });
  await api().post(`/api/concierges/${c.body.id}/approve`).set(auth(admin.token));
  const cyclist = await signup('cyclist');
  stripeState.enabled = true;
  return { siteId: c.body.id as string, cyclist };
}

const invoice = (id: string, subscription: string, start: number) =>
  ({
    id,
    amount_paid: 2490,
    parent: { subscription_details: { subscription } },
    lines: { data: [{ period: { start, end: start + 30 * 86_400 } }] },
  }) as unknown as Stripe.Invoice;

describe('passes with Stripe (B3)', () => {
  beforeAll(async () => {
    await ensurePassPlans();
  });
  beforeEach(() => {
    // Un client Stripe par cycliste : `profiles.stripe_customer_id` est unique.
    stub.customers.create.mockReset().mockImplementation(async () => ({ id: `cus_${Math.random().toString(36).slice(2)}` }));
    stub.products.retrieve.mockReset().mockResolvedValue({ id: 'bikeconciergerie_pass_monthly' });
    stub.subscriptions.update.mockReset().mockResolvedValue({});
    stub.subscriptions.cancel.mockReset().mockResolvedValue({});
  });

  it('holds the spot of an unpaid pass: no other pass or reservation takes it, until the hold lapses', async () => {
    const { siteId, cyclist } = await setup(1);
    stub.subscriptions.create.mockReset().mockImplementation(async () => ({
      id: `sub_${Math.random().toString(36).slice(2)}`,
      latest_invoice: { confirmation_secret: { client_secret: 'cs_test_secret' } },
    }));
    const subscribe = (token: string) =>
      api().post('/api/passes').set(auth(token)).send({ plan_code: 'monthly', concierge_id: siteId });

    const first = await subscribe(cyclist.token);
    expect(first.status).toBe(201);
    expect(first.body.pass.status).toBe('pending'); // pas encore de réservation-période

    // La place est retenue : ni un autre pass, ni une réservation, et la fiche l'affiche complète.
    const other = await signup('cyclist');
    expect((await subscribe(other.token)).status).toBe(409);
    const start = new Date(Date.now() + 86_400_000);
    const end = new Date(start.getTime() + 86_400_000);
    const booking = { concierge_id: siteId, start_date: start.toISOString(), end_date: end.toISOString() };
    expect((await api().post('/api/reservations').set(auth(other.token)).send(booking)).status).toBe(409);
    const avail = await api().get(`/api/concierges/${siteId}/availability`).query({ start: start.toISOString(), end: end.toISOString() });
    expect(avail.body.available).toBe(0);
    // Au-delà de la période du pass, le site reste réservable.
    const later = new Date(Date.now() + 40 * 86_400_000);
    const after = await api().post('/api/reservations').set(auth(other.token)).send({
      concierge_id: siteId, start_date: later.toISOString(), end_date: new Date(later.getTime() + 86_400_000).toISOString(),
    });
    expect(after.status).toBe(201);

    // Demande abandonnée : passé le délai de retenue, la place se libère.
    await prisma.pass.update({ where: { id: first.body.pass.id }, data: { createdAt: new Date(Date.now() - 31 * 60_000) } });
    expect((await subscribe(other.token)).status).toBe(201);
  });

  it('creates an incomplete subscription at the site price and returns the first invoice secret', async () => {
    const { siteId, cyclist } = await setup();
    const subId = `sub_${Date.now()}`;
    stub.subscriptions.create.mockReset().mockResolvedValue({
      id: subId,
      latest_invoice: { confirmation_secret: { client_secret: 'cs_test_secret' } },
    });

    const res = await api().post('/api/passes').set(auth(cyclist.token)).send({ plan_code: 'monthly', concierge_id: siteId });
    expect(res.status).toBe(201);
    expect(res.body.client_secret).toBe('cs_test_secret');
    expect(res.body.pass.status).toBe('pending'); // actif au webhook invoice.paid

    const [params, options] = stub.subscriptions.create.mock.calls[0];
    expect(params.items[0].price_data).toMatchObject({ unit_amount: 2490, recurring: { interval: 'month' } });
    expect(params.payment_behavior).toBe('default_incomplete');
    expect(options.idempotencyKey).toBe(`pass_${res.body.pass.id}`);
    expect((await prisma.profile.findUnique({ where: { id: cyclist.userId } }))!.stripeCustomerId).toMatch(/^cus_/);
  });

  it('writes each paid invoice once, renews, then follows payment failure and deletion', async () => {
    const { siteId, cyclist } = await setup();
    const subId = `sub_${Date.now()}_b`;
    stub.subscriptions.create.mockReset().mockResolvedValue({ id: subId, latest_invoice: null });
    const { pass } = await startPass(cyclist.userId, { planCode: 'monthly', conciergeId: siteId });

    const t0 = Math.floor(Date.now() / 1000);
    const first = invoice(`in_${subId}_1`, subId, t0);
    await onInvoicePaid(first);
    await onInvoicePaid(first); // webhook rejoué
    const afterFirst = await prisma.reservation.findMany({ where: { passId: pass.id }, include: { commission: true } });
    expect(afterFirst).toHaveLength(1);
    expect(afterFirst.every((r) => r.commission)).toBe(true);
    expect((await prisma.pass.findUniqueOrThrow({ where: { id: pass.id } })).status).toBe('active');

    await onInvoicePaid(invoice(`in_${subId}_2`, subId, t0 + 30 * 86_400)); // renouvellement
    expect(await prisma.commission.count({ where: { reservation: { passId: pass.id } } })).toBe(2);

    await onInvoicePaymentFailed(invoice(`in_${subId}_3`, subId, t0 + 60 * 86_400));
    expect((await prisma.pass.findUniqueOrThrow({ where: { id: pass.id } })).status).toBe('past_due');

    await onSubscriptionDeleted({ id: subId });
    const ended = await prisma.pass.findUniqueOrThrow({ where: { id: pass.id } });
    expect(ended.status).toBe('cancelled');
    expect(ended.autoRenew).toBe(false);
  });

  it('cancels at period end once paid, immediately while still unpaid', async () => {
    const { siteId, cyclist } = await setup();
    const subId = `sub_${Date.now()}_c`;
    stub.subscriptions.create.mockReset().mockResolvedValue({ id: subId, latest_invoice: null });
    const { pass } = await startPass(cyclist.userId, { planCode: 'monthly', conciergeId: siteId });

    const unpaid = await cancelPass(cyclist.userId, pass.id);
    expect(stub.subscriptions.cancel).toHaveBeenCalledWith(subId);
    expect(unpaid.status).toBe('cancelled');

    const subId2 = `sub_${Date.now()}_d`;
    stub.subscriptions.create.mockReset().mockResolvedValue({ id: subId2, latest_invoice: null });
    const { pass: second } = await startPass(cyclist.userId, { planCode: 'monthly', conciergeId: siteId });
    await onInvoicePaid(invoice(`in_${subId2}_1`, subId2, Math.floor(Date.now() / 1000)));
    const paid = await cancelPass(cyclist.userId, second.id);
    expect(stub.subscriptions.update).toHaveBeenCalledWith(subId2, { cancel_at_period_end: true });
    expect(paid.status).toBe('active');
    expect(paid.autoRenew).toBe(false);
  });
});
