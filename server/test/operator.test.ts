import { describe, it, expect, beforeAll } from 'vitest';
import { api, signup, auth, ADMIN_CODE, window, pinCommissionRate, inviteAndAccept, type Account } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { ensurePassPlans } from '../src/passPlans.js';

// C1 — console opérateur : périmètre de l'organisation, agrégats, pagination, performance.

const admin = { token: '' };
/** Conditions figées à la réservation (lot F) : celles des sites créés ci-dessous. */
const BOOKED = { bookedHourlyRate: 2, bookedDailyRate: 6, bookedCancellationCutoffHours: 24, bookedCancellationFeeRate: 0 };

async function siteOf(owner: Account, name: string, capacity = 4) {
  const c = await api()
    .post('/api/concierges')
    .set(auth(owner.token))
    .send({ name, address: '1 rue Op', city: 'Lyon', postal_code: '69001', hourly_rate: 2, daily_rate: 6, monthly_rate: 24.9, capacity });
  await api().post(`/api/concierges/${c.body.id}/approve`).set(auth(admin.token));
  return c.body.id as string;
}

/** Organisation `operator` d'un hôte, avec `siteCount` conciergeries rattachées. */
async function operatorWithSites(siteCount: number) {
  const owner = await signup('owner');
  const org = await api().post('/api/organizations').set(auth(owner.token)).send({ name: `Op ${Date.now()}`, type: 'operator' });
  const siteIds: string[] = [];
  for (let i = 0; i < siteCount; i++) {
    const id = await siteOf(owner, `Site ${String.fromCharCode(65 + i)} ${Date.now()}`, 4 + i);
    await api().post(`/api/organizations/${org.body.id}/sites`).set(auth(owner.token)).send({ concierge_id: id });
    siteIds.push(id);
  }
  return { owner, orgId: org.body.id as string, siteIds };
}

const overview = (token: string, orgId: string) => api().get(`/api/operator/${orgId}/overview`).set(auth(token));

describe('operator console (C1)', () => {
  beforeAll(async () => {
    admin.token = (await signup('admin', { adminCode: ADMIN_CODE })).token;
    await ensurePassPlans();
    await pinCommissionRate(0.15, 0);
  });

  it('aggregates occupancy, passes, revenue and what is still due, across the organisation sites', async () => {
    const { owner, orgId, siteIds } = await operatorWithSites(2);
    const cyclist = await signup('cyclist');
    const now = Date.now();
    // Une place occupée maintenant sur le site A.
    await prisma.reservation.create({
      data: {
        cyclistId: cyclist.userId, conciergeId: siteIds[0], startDate: new Date(now - 3_600_000),
        endDate: new Date(now + 3_600_000), totalAmount: 4, status: 'in_progress', paymentStatus: 'paid',
        ...BOOKED,
      },
    });
    // Une réservation payée (4 € ⇒ part hôte 3,40 €) sur le site B.
    const booked = await api().post('/api/reservations').set(auth(cyclist.token)).send({ concierge_id: siteIds[1], ...window(1700) });
    await api().post(`/api/payments/${booked.body.id}/confirm`).set(auth(cyclist.token));
    // Un pass actif sur le site A.
    const monthly = await prisma.passPlan.findUniqueOrThrow({ where: { code: 'monthly' } });
    await prisma.pass.create({ data: { userId: cyclist.userId, planId: monthly.id, conciergeId: siteIds[0], status: 'active' } });

    const res = await overview(owner.token, orgId);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ site_count: 2, capacity: 9, occupied: 1, active_passes: 1, open_disputes: 0 });
    expect(res.body.revenue_net).toBeCloseTo(3.4, 5);
    expect(res.body.revenue_gross).toBeCloseTo(4, 5);
    expect(res.body.payout_due).toBeCloseTo(3.4, 5);

    const sites = await api().get(`/api/operator/${orgId}/sites`).query({ limit: 1 }).set(auth(owner.token));
    expect(sites.body.total).toBe(2);
    expect(sites.body.sites).toHaveLength(1);
    expect(sites.body.sites[0]).toMatchObject({ id: siteIds[0], occupied: 1, active_passes: 1 });
    const page2 = await api().get(`/api/operator/${orgId}/sites`).query({ limit: 1, offset: 1 }).set(auth(owner.token));
    expect(page2.body.sites[0].revenue_net).toBeCloseTo(3.4, 5);
  });

  it('stays inside the organisation: non-members, employer organisations and foreign sites are 404', async () => {
    const { owner, orgId, siteIds } = await operatorWithSites(1);
    const other = await operatorWithSites(1);
    const stranger = await signup('owner');

    expect((await overview(stranger.token, orgId)).status).toBe(404);
    expect((await api().get(`/api/operator/${orgId}/sites/${other.siteIds[0]}`).set(auth(owner.token))).status).toBe(404);
    expect((await api().get(`/api/operator/${orgId}/sites/${siteIds[0]}`).set(auth(owner.token))).status).toBe(200);

    const employer = await api().post('/api/organizations').set(auth(owner.token)).send({ name: 'Employeur', type: 'employer' });
    expect((await overview(owner.token, employer.body.id)).status).toBe(404);
    expect((await overview(owner.token, 'not-a-uuid')).status).toBe(404);
    expect((await api().get(`/api/operator/${orgId}/overview`)).status).toBe(401);
  });

  it('returns zeros for an organisation without sites, and the team only to those who manage it', async () => {
    const { owner, orgId } = await operatorWithSites(0);
    const empty = await overview(owner.token, orgId);
    expect(empty.body).toMatchObject({ site_count: 0, capacity: 0, occupied: 0, active_passes: 0, revenue_net: 0, payout_due: 0 });
    expect((await api().get(`/api/operator/${orgId}/sites`).set(auth(owner.token))).body).toMatchObject({ total: 0, sites: [] });

    const { owner: o2, orgId: org2, siteIds } = await operatorWithSites(1);
    const staff = await signup('cyclist');
    expect((await inviteAndAccept(o2.token, org2, staff, 'staff')).status).toBe(201);
    const asOwner = await api().get(`/api/operator/${org2}/sites/${siteIds[0]}`).set(auth(o2.token));
    expect(asOwner.body.team.map((t: { role: string }) => t.role)).toEqual(['owner', 'staff']);
    expect(asOwner.body.rates).toMatchObject({ hourly: 2, daily: 6, monthly: 24.9 });
    const asStaff = await api().get(`/api/operator/${org2}/sites/${siteIds[0]}`).set(auth(staff.token));
    expect(asStaff.status).toBe(200);
    expect(asStaff.body.team).toBeNull();
  });

  it('answers the overview in under 300 ms with 1 000 reservations', async () => {
    const { owner, orgId, siteIds } = await operatorWithSites(1);
    const cyclist = await signup('cyclist');
    const base = Date.UTC(2031, 0, 1);
    await prisma.reservation.createMany({
      data: Array.from({ length: 1000 }, (_, i) => ({
        cyclistId: cyclist.userId,
        conciergeId: siteIds[0],
        startDate: new Date(base + i * 3_600_000),
        endDate: new Date(base + i * 3_600_000 + 1_800_000),
        totalAmount: 2,
        status: 'completed',
        paymentStatus: 'paid',
        ...BOOKED,
      })),
    });
    await overview(owner.token, orgId); // chauffe (connexions, plans de requête)
    const timings: number[] = [];
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      expect((await overview(owner.token, orgId)).status).toBe(200);
      timings.push(performance.now() - t0);
    }
    timings.sort((a, b) => a - b);
    expect(timings[1]).toBeLessThan(300); // médiane
  });
});
