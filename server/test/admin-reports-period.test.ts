import { describe, it, expect } from 'vitest';
import { api, signup, auth, createApprovedConcierge, window } from './helpers.js';
import { prisma } from '../src/prisma.js';

/** Recule une réservation payée et sa commission de `months` mois. */
async function backdate(reservationId: string, months: number) {
  const when = new Date();
  when.setUTCMonth(when.getUTCMonth() - months);
  await prisma.commission.updateMany({ where: { reservationId }, data: { createdAt: when } });
  await prisma.reservation.update({ where: { id: reservationId }, data: { createdAt: when } });
}

async function paidReservation(conciergeId: string, cyclistToken: string, dayOffset: number) {
  const created = await api()
    .post('/api/reservations')
    .set(auth(cyclistToken))
    .send({ concierge_id: conciergeId, ...window(dayOffset) });
  await api().post(`/api/payments/${created.body.id}/confirm`).set(auth(cyclistToken));
  return created.body.id;
}

const report = async (token: string, months: number) => {
  const res = await api().get('/api/admin/reports').query({ months }).set(auth(token));
  expect(res.status).toBe(200);
  return res.body;
};

describe('admin reports — period scoping', () => {
  it('applies the selected period to the totals, not just to the charts', async () => {
    const { concierge, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');

    const recent = await paidReservation(concierge.id, cyclist.token, 930);
    const old = await paidReservation(concierge.id, cyclist.token, 931);
    await backdate(old, 10);

    const short = await report(admin.token, 1);
    const long = await report(admin.token, 24);

    // Les tuiles portaient sur toute la base : elles étaient identiques quelle
    // que soit la période, et contredisaient le graphique juste en dessous.
    expect(long.totals.gmv).toBeGreaterThan(short.totals.gmv);
    expect(long.totals.commission).toBeGreaterThan(short.totals.commission);

    // Et elles concordent désormais avec la série affichée.
    const sumOf = (r: { monthly: { gmv: number }[] }) =>
      Math.round(r.monthly.reduce((s, m) => s + m.gmv, 0) * 100) / 100;
    expect(sumOf(short)).toBeCloseTo(short.totals.gmv, 2);
    expect(sumOf(long)).toBeCloseTo(long.totals.gmv, 2);

    void recent;
  });

  it('scopes the breakdowns and the top concierges too', async () => {
    const { concierge, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const old = await paidReservation(concierge.id, cyclist.token, 932);
    await backdate(old, 10);

    const short = await report(admin.token, 1);
    const long = await report(admin.token, 24);

    const count = (byStatus: Record<string, number>) =>
      Object.values(byStatus).reduce((a, b) => a + b, 0);
    expect(count(long.reservations_by_status)).toBeGreaterThan(count(short.reservations_by_status));

    // Le classement se prête mal à une comparaison stricte sur une base
    // partagée : les cinq conciergeries de tête peuvent avoir tout leur revenu
    // dans le mois courant, auquel cas les deux fenêtres coïncident légitimement.
    // L'invariant qui tient toujours est la monotonie.
    const topRevenue = (r: { top_concierges: { revenue: number }[] }) =>
      r.top_concierges.reduce((s, c) => s + c.revenue, 0);
    expect(topRevenue(long)).toBeGreaterThanOrEqual(topRevenue(short));
    expect(long.top_concierges.length).toBeLessThanOrEqual(5);
  });

  it('exposes the period start and keeps the month buckets aligned with it', async () => {
    const admin = await signup('admin', { adminCode: process.env.ADMIN_SIGNUP_CODE || 'SECRET-ADMIN-CODE' });
    const body = await report(admin.token, 3);

    expect(body.months).toBe(3);
    expect(body.monthly).toHaveLength(3);
    const start = new Date(body.period_start);
    expect(start.getUTCDate()).toBe(1);
    expect(body.monthly[0].month).toBe(
      `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, '0')}`,
    );
  });

  it('exports the displayed period as CSV', async () => {
    const { concierge, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    await paidReservation(concierge.id, cyclist.token, 933);

    const res = await api()
      .get('/api/admin/reports/export.csv')
      .query({ months: 3 })
      .set(auth(admin.token));

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toContain('reporting-3-mois.csv');
    const lines = res.text.trim().split('\r\n');
    // En-tête + 3 mois + la ligne de total.
    expect(lines).toHaveLength(5);
    expect(lines[0]).toContain('Volume (GMV)');
    expect(lines[4]).toContain('Total 3 mois');
  });

  it('forbids non-admins on the export too', async () => {
    const cyclist = await signup('cyclist');
    const res = await api().get('/api/admin/reports/export.csv').set(auth(cyclist.token));
    expect(res.status).toBe(403);
  });
});
