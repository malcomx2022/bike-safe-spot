import { describe, it, expect, beforeAll } from 'vitest';
import { api, signup, auth, ADMIN_CODE, pinCommissionRate } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { ensurePassPlans } from '../src/passPlans.js';

// B3 — pass en abonnement, mode mock (sans Stripe) : la première période est payée tout de suite.

async function siteWithRate(monthlyRate: number | null, capacity = 5) {
  const admin = await signup('admin', { adminCode: ADMIN_CODE });
  const owner = await signup('owner');
  const c = await api()
    .post('/api/concierges')
    .set(auth(owner.token))
    .send({
      name: `Pass-${Date.now()}`, address: '1 rue du Pass', city: 'Lyon', postal_code: '69001',
      hourly_rate: 2, daily_rate: 6, capacity, ...(monthlyRate === null ? {} : { monthly_rate: monthlyRate }),
    });
  await api().post(`/api/concierges/${c.body.id}/approve`).set(auth(admin.token));
  return c.body.id as string;
}

const subscribe = (token: string, conciergeId: string, plan = 'monthly') =>
  api().post('/api/passes').set(auth(token)).send({ plan_code: plan, concierge_id: conciergeId, immediate_start: true });

describe('passes (B3, mock mode)', () => {
  beforeAll(async () => {
    await ensurePassPlans();
    await pinCommissionRate(0.15, 0);
  });

  it('activates a monthly pass with a paid 30-day period, commission and ledger', async () => {
    const siteId = await siteWithRate(24.9);
    const cyclist = await signup('cyclist');
    const res = await subscribe(cyclist.token, siteId);
    expect(res.status).toBe(201);
    expect(res.body.amount).toBe(24.9);
    expect(res.body.client_secret).toBeNull();
    expect(res.body.pass.status).toBe('active');
    expect(res.body.pass.auto_renew).toBe(true);
    const days = (Date.parse(res.body.pass.ends_at) - Date.parse(res.body.pass.starts_at)) / 86_400_000;
    expect(days).toBeCloseTo(30, 5);

    const periods = await prisma.reservation.findMany({
      where: { passId: res.body.pass.id },
      include: { commission: true, validationCode: true },
    });
    expect(periods).toHaveLength(1);
    expect(periods[0].paymentStatus).toBe('paid');
    expect(periods[0].validationCode).not.toBeNull(); // accès : le code de la période
    const c = periods[0].commission!;
    expect(Number(c.platformAmount) + Number(c.ownerPayoutAmount)).toBeCloseTo(24.9, 5);
    const gmv = await prisma.ledgerEntry.aggregate({ where: { reservationId: periods[0].id, account: 'gmv' }, _sum: { amount: true } });
    expect(Number(gmv._sum.amount)).toBeCloseTo(24.9, 5);
  });

  it('refuses a second open pass on the same site (409), an unknown plan and a site without monthly rate', async () => {
    const siteId = await siteWithRate(24.9);
    const cyclist = await signup('cyclist');
    expect((await subscribe(cyclist.token, siteId)).status).toBe(201);
    expect((await subscribe(cyclist.token, siteId)).status).toBe(409);
    expect((await subscribe(cyclist.token, siteId, 'day')).status).toBe(400);
    expect((await subscribe(cyclist.token, await siteWithRate(null))).status).toBe(400);
    expect((await api().post('/api/passes').send({ plan_code: 'monthly', concierge_id: siteId, immediate_start: true })).status).toBe(401);
  });

  it('refuses a pass on a full site (409): by a pass, then by an ordinary reservation', async () => {
    // Complet à cause d'un pass : sa réservation-période occupe la seule place.
    const byPass = await siteWithRate(24.9, 1);
    expect((await subscribe((await signup('cyclist')).token, byPass)).status).toBe(201);
    const refused = await subscribe((await signup('cyclist')).token, byPass);
    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatch(/Plus de place/);
    // Rien n'a été créé pour le cycliste refusé : il pourra réessayer plus tard.
    expect(await prisma.pass.count({ where: { conciergeId: byPass } })).toBe(1);

    // Complet à cause d'une réservation qui chevauche les 30 jours du pass.
    const byBooking = await siteWithRate(24.9, 1);
    const booker = await signup('cyclist');
    const start = new Date(Date.now() + 10 * 86_400_000);
    const booked = await api().post('/api/reservations').set(auth(booker.token)).send({
      concierge_id: byBooking,
      start_date: start.toISOString(),
      end_date: new Date(start.getTime() + 86_400_000).toISOString(),
    });
    expect(booked.status).toBe(201);
    expect((await subscribe((await signup('cyclist')).token, byBooking)).status).toBe(409);
  });

  it('gives the last spot to only one of two simultaneous subscriptions', async () => {
    const siteId = await siteWithRate(24.9, 1);
    const [a, b] = [await signup('cyclist'), await signup('cyclist')];
    const results = await Promise.all([subscribe(a.token, siteId), subscribe(b.token, siteId)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await prisma.reservation.count({ where: { conciergeId: siteId } })).toBe(1);
  });

  it('prices the yearly pass at 10 × the site monthly rate', async () => {
    const cyclist = await signup('cyclist');
    const res = await subscribe(cyclist.token, await siteWithRate(24.9), 'yearly');
    expect(res.status).toBe(201);
    expect(res.body.amount).toBe(249);
  });

  it('lists my passes and cancels at period end; nobody else can cancel it', async () => {
    const siteId = await siteWithRate(24.9);
    const cyclist = await signup('cyclist');
    const other = await signup('cyclist');
    const { body } = await subscribe(cyclist.token, siteId);

    const mine = await api().get('/api/passes/mine').set(auth(cyclist.token));
    expect(mine.body[0].plan.code).toBe('monthly');
    expect(mine.body[0].concierge_services.id).toBe(siteId);

    expect((await api().post(`/api/passes/${body.pass.id}/cancel`).set(auth(other.token))).status).toBe(404);
    const cancelled = await api().post(`/api/passes/${body.pass.id}/cancel`).set(auth(cyclist.token));
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe('active'); // garde sa période en cours
    expect(cancelled.body.auto_renew).toBe(false);
  });
});
