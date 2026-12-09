import { describe, it, expect } from 'vitest';
import { api, signup, auth, createApprovedConcierge, window, pinCommissionRate, endServices } from './helpers.js';

/** Réserve, paie, et renvoie l'identifiant de la réservation. */
async function paidReservation(conciergeId: string, cyclistToken: string, dayOffset: number) {
  const created = await api()
    .post('/api/reservations')
    .set(auth(cyclistToken))
    .send({ concierge_id: conciergeId, ...window(dayOffset) });
  expect(created.status).toBe(201);
  const paid = await api().post(`/api/payments/${created.body.id}/confirm`).set(auth(cyclistToken));
  expect(paid.status).toBe(200);
  return created.body.id;
}

const mine = async (token: string, qs: Record<string, string | number> = {}) => {
  const res = await api().get('/api/commissions/mine').query(qs).set(auth(token));
  expect(res.status).toBe(200);
  return res.body;
};

describe('owner commissions — totals, filters and payout reference', () => {
  it('exclut les commissions remboursées du revenu net', async () => {
    await pinCommissionRate(0.15);
    const { concierge, owner, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    await paidReservation(concierge.id, cyclist.token, 700);
    const refunded = await paidReservation(concierge.id, cyclist.token, 701);
    await api()
      .post(`/api/payments/${refunded}/refund`)
      .set(auth(admin.token))
      .send({ reason: 'Conciergerie fermée le jour dit' });

    const body = await mine(owner.token);
    // La page totalisait côté client sans exclure les remboursements : elle
    // annonçait un revenu que /owner/stats contredisait.
    expect(body.totals.refunded).toBeGreaterThan(0);
    expect(body.totals.earned).toBe(
      Math.round((body.totals.pending + body.totals.paid) * 100) / 100,
    );

    const stats = await api().get('/api/owner/stats').set(auth(owner.token));
    // Les deux écrans du propriétaire doivent annoncer le même revenu net.
    expect(body.totals.earned).toBeCloseTo(stats.body.totals.net_earned, 2);
  });

  it('borne la liste et la pagine', async () => {
    const { concierge, owner } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    await paidReservation(concierge.id, cyclist.token, 710);
    await paidReservation(concierge.id, cyclist.token, 711);

    const first = await mine(owner.token, { limit: 1, offset: 0 });
    const second = await mine(owner.token, { limit: 1, offset: 1 });
    expect(first.total).toBe(2);
    expect(first.commissions).toHaveLength(1);
    expect(second.commissions[0].id).not.toBe(first.commissions[0].id);
  });

  it('filtre par statut sans déformer les totaux', async () => {
    const { concierge, owner, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    await paidReservation(concierge.id, cyclist.token, 720);
    const refunded = await paidReservation(concierge.id, cyclist.token, 721);
    await api()
      .post(`/api/payments/${refunded}/refund`)
      .set(auth(admin.token))
      .send({ reason: 'Annulation exceptionnelle du propriétaire' });

    const all = await mine(owner.token);
    const onlyRefunded = await mine(owner.token, { status: 'refunded' });
    expect(onlyRefunded.total).toBe(1);
    expect(onlyRefunded.commissions[0].status).toBe('refunded');
    // Les tuiles servent d'onglets : elles doivent rester stables quand on en
    // sélectionne une, sinon l'onglet actif se vide lui-même.
    expect(onlyRefunded.totals).toEqual(all.totals);
    expect(onlyRefunded.counts).toEqual(all.counts);
  });

  it('borne les totaux à la période demandée', async () => {
    const { concierge, owner } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    await paidReservation(concierge.id, cyclist.token, 730);

    const now = await mine(owner.token);
    const future = await mine(owner.token, { from: '2099-01-01T00:00:00.000Z' });
    expect(now.totals.earned).toBeGreaterThan(0);
    expect(future.total).toBe(0);
    expect(future.totals.earned).toBe(0);
  });

  it('joint la conciergerie, la réservation et le lot de reversement', async () => {
    const { concierge, owner, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    await paidReservation(concierge.id, cyclist.token, 740);
    await endServices(owner.userId);
    await api()
      .post('/api/payouts/run')
      .set(auth(admin.token))
      .send({ auto_process: true });

    const body = await mine(owner.token);
    const line = body.commissions[0];
    // Ces champs étaient déjà envoyés (ou à une jointure près) et n'étaient
    // affichés nulle part : la ligne se résumait à un identifiant tronqué.
    expect(line.reservations.concierge_services.name).toBe(concierge.name);
    expect(line.reservations.start_date).toBeTruthy();
    if (line.status === 'paid') expect(line.payout_reference).toMatch(/^PO-/);
  });

  it('ne montre que les commissions du compte appelant', async () => {
    const { concierge, owner } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    await paidReservation(concierge.id, cyclist.token, 750);
    const stranger = await signup('owner');

    const body = await mine(stranger.token);
    expect(body.total).toBe(0);
    expect(body.commissions).toHaveLength(0);
    const own = await mine(owner.token);
    expect(own.total).toBe(1);
  });

  it("reprend la période dans l'export CSV", async () => {
    const { concierge, owner } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    await paidReservation(concierge.id, cyclist.token, 760);

    const full = await api().get('/api/commissions/export.csv').set(auth(owner.token));
    const future = await api()
      .get('/api/commissions/export.csv')
      .query({ from: '2099-01-01T00:00:00.000Z' })
      .set(auth(owner.token));

    expect(full.status).toBe(200);
    // Sans la période, exporter « août » renvoyait tout l'historique.
    expect(full.text.trim().split('\r\n').length).toBeGreaterThan(1);
    expect(future.text.trim().split('\r\n')).toHaveLength(1);
  });

  it('laisse le propriétaire télécharger le bordereau de son lot', async () => {
    const { concierge, owner, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    await paidReservation(concierge.id, cyclist.token, 770);
    await endServices(owner.userId);
    await api().post('/api/payouts/run').set(auth(admin.token)).send({});

    const batches = await api().get('/api/payouts').query({ scope: 'owner' }).set(auth(owner.token));
    expect(batches.status).toBe(200);
    expect(batches.body.payouts.length).toBeGreaterThan(0);

    // Route ouverte au propriétaire depuis toujours, offerte par aucun écran.
    const pdf = await api()
      .get(`/api/payouts/${batches.body.payouts[0].id}/bordereau`)
      .set(auth(owner.token));
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toContain('pdf');

    const stranger = await signup('owner');
    const denied = await api()
      .get(`/api/payouts/${batches.body.payouts[0].id}/bordereau`)
      .set(auth(stranger.token));
    expect(denied.status).toBe(403);
  });

  it('exige une session', async () => {
    const anonymous = await api().get('/api/commissions/mine');
    expect(anonymous.status).toBe(401);
  });
});
