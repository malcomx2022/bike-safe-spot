import { describe, it, expect } from 'vitest';
import { api, signup, auth, createApprovedConcierge, window, endServices } from './helpers.js';

async function bookAndPay(conciergeId: string, cyclistToken: string, w: { start_date: string; end_date: string }) {
  const created = await api().post('/api/reservations').set(auth(cyclistToken)).send({ concierge_id: conciergeId, ...w });
  await api().post(`/api/payments/${created.body.id}/confirm`).set(auth(cyclistToken));
  return created.body.id;
}

const stats = async (token: string) => (await api().get('/api/admin/stats').set(auth(token))).body;

describe('admin stats (dashboard)', () => {
  it('agrees with /admin/reports on money, refunds included', async () => {
    const { concierge, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');

    // Le tableau de bord est cumulé depuis le lancement, le reporting est borné
    // à la période choisie : leurs totaux ne sont plus égaux dès qu'il existe des
    // données plus anciennes. Ce qui doit rester commun, ce sont les définitions —
    // on mesure donc l'écart que ces deux réservations creusent sur chaque écran.
    const before = {
      dashboard: await stats(admin.token),
      reports: (await api().get('/api/admin/reports').query({ months: 6 }).set(auth(admin.token)))
        .body,
    };

    const kept = await bookAndPay(concierge.id, cyclist.token, window(600));
    const refunded = await bookAndPay(concierge.id, cyclist.token, window(601));

    // Un remboursement intégral doit sortir la commission de la recette.
    await api()
      .post(`/api/payments/${refunded}/refund`)
      .set(auth(admin.token))
      .send({ reason: 'Remboursement de test' });

    const [dashboard, reports] = await Promise.all([
      stats(admin.token),
      api().get('/api/admin/reports').query({ months: 6 }).set(auth(admin.token)),
    ]);

    // La commission exclut la réservation remboursée des deux côtés…
    expect(dashboard.commission - before.dashboard.commission).toBeCloseTo(
      reports.body.totals.commission - before.reports.totals.commission,
      2,
    );
    // …et le GMV l'inclut des deux côtés.
    expect(dashboard.revenue - before.dashboard.revenue).toBeCloseTo(
      reports.body.totals.gmv - before.reports.totals.gmv,
      2,
    );
    expect(kept).toBeTruthy();
  });

  it('counts the open disputes an admin still has to resolve', async () => {
    const { concierge, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const rid = await bookAndPay(concierge.id, cyclist.token, window(602));

    const before = await stats(admin.token);
    await api()
      .post('/api/disputes')
      .set(auth(cyclist.token))
      .send({ reservation_id: rid, reason: 'Vélo rendu endommagé' });
    const after = await stats(admin.token);

    expect(after.open_disputes).toBe(before.open_disputes + 1);
  });

  it('counts the payouts still waiting to be processed', async () => {
    const { concierge, admin, owner } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    await bookAndPay(concierge.id, cyclist.token, window(603));
    // Lot AC : seule une prestation rendue entre dans un lot.
    await endServices(owner.userId);

    const before = await stats(admin.token);
    // Sans auto_process, le versement reste à traiter.
    await api().post('/api/payouts/run').set(auth(admin.token)).send({});
    const after = await stats(admin.token);

    expect(after.pending_payouts).toBeGreaterThan(before.pending_payouts);
  });

  it('is refused to a non-admin', async () => {
    const owner = await signup('owner');
    const res = await api().get('/api/admin/stats').set(auth(owner.token));
    expect(res.status).toBe(403);
  });
});
