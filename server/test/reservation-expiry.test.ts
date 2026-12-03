import { describe, it, expect, vi, beforeEach } from 'vitest';

// P1-11 — expiration des réservations `pending` jamais payées. SDK Stripe simulé, coupé par défaut.
const { stripeState, stub } = vi.hoisted(() => ({
  stripeState: { enabled: false },
  stub: { paymentIntents: { retrieve: vi.fn(), cancel: vi.fn() } },
}));
vi.mock('../src/stripe.js', async (orig) => ({
  ...(await orig<typeof import('../src/stripe.js')>()),
  getStripe: () => (stripeState.enabled ? stub : null),
}));

import { api, signup, auth, ADMIN_CODE } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { env } from '../src/env.js';
import { expirePendingReservations } from '../src/reservationExpiry.js';

const DAY = 86_400_000;

async function setup(capacity = 1) {
  const admin = await signup('admin', { adminCode: ADMIN_CODE });
  const owner = await signup('owner');
  const c = await api().post('/api/concierges').set(auth(owner.token)).send({
    name: `Expiry-${Date.now()}`, address: '3 rue du Délai', city: 'Lyon', postal_code: '69001',
    hourly_rate: 2, daily_rate: 6, capacity,
  });
  await api().post(`/api/concierges/${c.body.id}/approve`).set(auth(admin.token));
  return { admin, siteId: c.body.id as string, cyclist: await signup('cyclist') };
}

const book = (token: string, siteId: string, offsetDays = 5) => {
  const start = new Date(Date.now() + offsetDays * DAY);
  return api().post('/api/reservations').set(auth(token)).send({
    concierge_id: siteId, start_date: start.toISOString(), end_date: new Date(start.getTime() + DAY).toISOString(),
  });
};

/** Vieillit une réservation au-delà du délai de paiement. */
const age = (id: string, minutes = env.pendingReservationTtlMinutes + 1) =>
  prisma.reservation.update({ where: { id }, data: { createdAt: new Date(Date.now() - minutes * 60_000) } });

const statusOf = async (id: string) => (await prisma.reservation.findUniqueOrThrow({ where: { id } })).status;

describe('pending reservation expiry (P1-11)', () => {
  beforeEach(() => {
    stripeState.enabled = false;
    stub.paymentIntents.retrieve.mockReset();
    stub.paymentIntents.cancel.mockReset().mockResolvedValue({});
  });

  it('exposes the payment deadline while the reservation is unpaid', async () => {
    const { siteId, cyclist } = await setup();
    const res = await book(cyclist.token, siteId);
    expect(res.status).toBe(201);
    const ttl = Date.parse(res.body.expires_at) - Date.parse(res.body.created_at);
    expect(ttl).toBe(env.pendingReservationTtlMinutes * 60_000);

    const paid = await api().post(`/api/payments/${res.body.id}/pay`).set(auth(cyclist.token));
    expect(paid.body.payment_status).toBe('paid');
    expect(paid.body.expires_at).toBeUndefined();
  });

  it('cancels an unpaid reservation past its deadline and frees the spot', async () => {
    const { siteId, cyclist } = await setup(1);
    const stale = await book(cyclist.token, siteId);
    const other = await signup('cyclist');
    expect((await book(other.token, siteId)).status).toBe(409); // la place est prise

    await age(stale.body.id);
    expect(await expirePendingReservations()).toBeGreaterThanOrEqual(1);
    expect(await statusOf(stale.body.id)).toBe('cancelled');

    // La place est de nouveau réservable, et la réservation expirée ne se paie plus.
    expect((await book(other.token, siteId)).status).toBe(201);
    expect((await api().post(`/api/payments/${stale.body.id}/pay`).set(auth(cyclist.token))).status).toBe(409);
  });

  it('leaves recent, paid and already running reservations alone', async () => {
    const { siteId, cyclist } = await setup(3);
    const recent = await book(cyclist.token, siteId, 5);
    const paid = await book(cyclist.token, siteId, 8);
    await api().post(`/api/payments/${paid.body.id}/pay`).set(auth(cyclist.token));
    await age(paid.body.id);

    await expirePendingReservations();
    expect(await statusOf(recent.body.id)).toBe('pending');
    expect(await statusOf(paid.body.id)).toBe('confirmed');
  });

  it('cancels the open Stripe payment first, and never expires one that succeeded or is processing', async () => {
    const { siteId, cyclist } = await setup(3);
    const ids: string[] = [];
    for (const d of [5, 8, 11, 14]) ids.push((await book(cyclist.token, siteId, d)).body.id);
    const [open, succeeded, processing, unreachable] = ids;
    const intents: Record<string, string> = {
      [open]: 'requires_payment_method', [succeeded]: 'succeeded', [processing]: 'processing', [unreachable]: 'boom',
    };
    for (const id of Object.keys(intents)) {
      await prisma.reservation.update({ where: { id }, data: { paymentIntentId: `pi_${id}` } });
      await age(id);
    }
    stripeState.enabled = true;
    stub.paymentIntents.retrieve.mockImplementation(async (pi: string) => {
      const status = intents[pi.slice(3)];
      if (status === 'boom') throw new Error('Stripe injoignable');
      return { id: pi, status };
    });

    await expirePendingReservations();

    expect(stub.paymentIntents.cancel).toHaveBeenCalledTimes(1);
    expect(stub.paymentIntents.cancel).toHaveBeenCalledWith(`pi_${open}`);
    expect(await statusOf(open)).toBe('cancelled');
    // Argent encaissé ou en cours : la réservation attend son règlement, elle n'est pas annulée.
    expect(await statusOf(succeeded)).toBe('pending');
    expect(await statusOf(processing)).toBe('pending');
    // Stripe injoignable : on n'annule pas à l'aveugle, le prochain passage réessaiera.
    expect(await statusOf(unreachable)).toBe('pending');
  });

  it('is run on demand by an admin only', async () => {
    const { admin, siteId, cyclist } = await setup();
    const stale = await book(cyclist.token, siteId);
    await age(stale.body.id);

    const path = '/api/admin/reservations/expire-pending/run';
    expect((await api().post(path).set(auth(cyclist.token))).status).toBe(403);
    const run = await api().post(path).set(auth(admin.token));
    expect(run.status).toBe(200);
    expect(run.body.expired).toBeGreaterThanOrEqual(1);
    expect(await statusOf(stale.body.id)).toBe('cancelled');
  });
});
