import { describe, it, expect, vi, beforeEach } from 'vitest';

// Lot AE (E6) — une réservation échue laissée de côté (paiement en cours, Stripe injoignable)
// n'est relue qu'après EXPIRY_RETRY_DELAY_MS : elle ne bloque plus les suivantes et ne coûte
// plus un appel Stripe à chaque passage. SDK Stripe simulé.
const { stub } = vi.hoisted(() => ({
  stub: { paymentIntents: { retrieve: vi.fn(), cancel: vi.fn() } },
}));
vi.mock('../src/stripe.js', async (orig) => ({
  ...(await orig<typeof import('../src/stripe.js')>()),
  getStripe: () => stub,
}));

import { api, signup, auth, ADMIN_CODE } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { env } from '../src/env.js';
import { expirePendingReservations, EXPIRY_RETRY_DELAY_MS } from '../src/reservationExpiry.js';

const DAY = 86_400_000;

async function pendingReservation(intentId: string) {
  const admin = await signup('admin', { adminCode: ADMIN_CODE });
  const owner = await signup('owner');
  const c = await api().post('/api/concierges').set(auth(owner.token)).send({
    name: `AE-expiry-${Date.now()}`, address: '4 rue du Délai', city: 'Lyon', postal_code: '69001',
    hourly_rate: 2, daily_rate: 6, capacity: 3,
  });
  await api().post(`/api/concierges/${c.body.id}/approve`).set(auth(admin.token));
  const cyclist = await signup('cyclist');
  const start = new Date(Date.now() + 5 * DAY);
  const res = await api().post('/api/reservations').set(auth(cyclist.token)).send({
    concierge_id: c.body.id, start_date: start.toISOString(), end_date: new Date(start.getTime() + DAY).toISOString(),
  });
  expect(res.status).toBe(201);
  // Vieillie au-delà du délai de paiement — avant toutes les autres réservations en attente de
  // la base de test, pour qu'elle soit dans le premier lot.
  await prisma.reservation.update({
    where: { id: res.body.id },
    data: { paymentIntentId: intentId, createdAt: new Date(Date.now() - 400 * DAY) },
  });
  return res.body.id as string;
}

describe('pending expiry skips (E6)', () => {
  beforeEach(() => {
    stub.paymentIntents.retrieve.mockReset();
    stub.paymentIntents.cancel.mockReset().mockResolvedValue({});
  });

  it('does not re-read a skipped reservation before the retry delay', async () => {
    expect(env.pendingReservationTtlMinutes).toBeGreaterThan(0);
    const intentId = `pi_ae_${Date.now()}`;
    const id = await pendingReservation(intentId);
    stub.paymentIntents.retrieve.mockImplementation(async (pi: string) => ({
      id: pi, status: pi === intentId ? 'processing' : 'canceled',
    }));

    const now = new Date();
    await expirePendingReservations(now);
    const callsFor = () => stub.paymentIntents.retrieve.mock.calls.filter(([pi]) => pi === intentId).length;
    expect(callsFor()).toBe(1);
    const row = await prisma.reservation.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe('pending');
    expect(row.expiryRetryAt?.getTime()).toBe(now.getTime() + EXPIRY_RETRY_DELAY_MS);

    // Passage suivant, une minute plus tard : elle n'est pas relue chez Stripe.
    await expirePendingReservations(new Date(now.getTime() + 60_000));
    expect(callsFor()).toBe(1);

    // Après le délai, elle est relue ; le paiement a échoué entre-temps ⇒ annulée.
    stub.paymentIntents.retrieve.mockImplementation(async (pi: string) => ({ id: pi, status: 'requires_payment_method' }));
    await expirePendingReservations(new Date(now.getTime() + EXPIRY_RETRY_DELAY_MS + 1000));
    expect(stub.paymentIntents.cancel).toHaveBeenCalledWith(intentId);
    expect((await prisma.reservation.findUniqueOrThrow({ where: { id } })).status).toBe('cancelled');
  });

  it('also defers a reservation whose payment Stripe cannot read', async () => {
    const intentId = `pi_ae_down_${Date.now()}`;
    const id = await pendingReservation(intentId);
    stub.paymentIntents.retrieve.mockImplementation(async (pi: string) => {
      if (pi === intentId) throw new Error('Stripe unreachable');
      return { id: pi, status: 'canceled' };
    });
    const now = new Date();
    await expirePendingReservations(now);
    const row = await prisma.reservation.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe('pending');
    expect(row.expiryRetryAt).not.toBeNull();
  });
});
