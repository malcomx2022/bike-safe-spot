import { describe, it, expect, beforeAll } from 'vitest';

// Lot AI : interface (point global du 2026-12-09, suite) — ce que le serveur sert aux écrans.
// F4 : une fiche fermée sort de la file de modération ; F5 : « dû » distingue ce qui est
// versable au prochain lot de ce qui attend la fin de la prestation ; F6 : la part gelée par une
// contestation bancaire est servie à part.
import { api, auth, signup, createApprovedConcierge, window, pinCommissionRate, endServices, ADMIN_CODE } from './helpers.js';
import { prisma } from '../src/prisma.js';

let day = 4300;

beforeAll(async () => {
  await pinCommissionRate(0.15, 0);
});

/** Réservation de 4 € payée (mock), à venir : hôte 3,40. */
async function paidBooking(conciergeId: string) {
  const cyclist = await signup('cyclist');
  const r = await api().post('/api/reservations').set(auth(cyclist.token)).send({ concierge_id: conciergeId, ...window(day++) });
  expect(r.status).toBe(201);
  expect((await api().post(`/api/payments/${r.body.id}/confirm`).set(auth(cyclist.token))).status).toBe(200);
  return r.body.id as string;
}

describe('Lot AI — F5/F6 : totaux des commissions', () => {
  it('« en attente » = versable au prochain lot + après la fin de la prestation ; le gelé à part', async () => {
    const site = await createApprovedConcierge(3);
    await paidBooking(site.concierge.id);
    await paidBooking(site.concierge.id);

    const before = (await api().get('/api/commissions/mine').set(auth(site.owner.token))).body;
    expect(before.totals).toMatchObject({ pending: 6.8, payable: 0, upcoming: 6.8, on_hold: 0 });
    expect(before.counts).toMatchObject({ pending: 2, payable: 0, upcoming: 2, on_hold: 0 });

    // Prestations rendues : tout devient versable.
    await endServices(site.owner.userId);
    const after = (await api().get('/api/commissions/mine').set(auth(site.owner.token))).body;
    expect(after.totals).toMatchObject({ pending: 6.8, payable: 6.8, upcoming: 0 });

    // Une contestation bancaire gèle une commission : comptée dans `earned`, servie à part.
    const one = await prisma.commission.findFirstOrThrow({ where: { ownerId: site.owner.userId } });
    await prisma.commission.update({ where: { id: one.id }, data: { status: 'on_hold' } });
    const held = (await api().get('/api/commissions/mine').set(auth(site.owner.token))).body;
    expect(held.totals).toMatchObject({ earned: 6.8, pending: 3.4, payable: 3.4, on_hold: 3.4 });
    expect(held.counts.on_hold).toBe(1);

    const stats = (await api().get('/api/owner/stats').set(auth(site.owner.token))).body;
    expect(stats.totals).toMatchObject({ net_earned: 6.8, on_hold: 3.4 });
  });

  it('côté admin, le versable et l’à-venir se somment au dû', async () => {
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    const { totals, counts } = (await api().get('/api/commissions/admin').set(auth(admin.token))).body;
    expect(Math.round((totals.payable + totals.upcoming) * 100) / 100).toBe(totals.pending);
    expect(counts.payable + counts.upcoming).toBe(counts.pending);
  });
});

describe('Lot AI — F4 : fiches fermées hors de la file de modération', () => {
  it('une fiche fermée n’est plus « en attente » : onglet `closed`, compteur à part', async () => {
    const owner = await signup('owner');
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    const created = await api()
      .post('/api/concierges')
      .set(auth(owner.token))
      .send({ name: 'Abri à fermer', address: '1 rue Test', city: 'Lyon', postal_code: '69001', hourly_rate: 2, daily_rate: 15, capacity: 2 });
    expect(created.status).toBe(201);
    const id = created.body.id as string;

    const list = (status: string) =>
      api().get(`/api/concierges/admin?status=${status}&limit=100&q=${encodeURIComponent('Abri à fermer')}`).set(auth(admin.token));
    expect((await list('pending')).body.concierges.map((c: { id: string }) => c.id)).toContain(id);
    const pendingBefore = (await list('pending')).body.counts;
    const statsBefore = (await api().get('/api/admin/stats').set(auth(admin.token))).body;

    // Fermée (effacement de l'hôte) alors qu'elle attendait la modération.
    await prisma.conciergeService.update({ where: { id }, data: { deletedAt: new Date(), name: 'Site fermé' } });

    const pending = await list('pending');
    expect(pending.body.concierges.map((c: { id: string }) => c.id)).not.toContain(id);
    expect(pending.body.counts.pending).toBe(pendingBefore.pending - 1);
    expect(pending.body.counts.closed).toBe((pendingBefore.closed ?? 0) + 1);

    const closed = await api().get('/api/concierges/admin?status=closed&limit=100').set(auth(admin.token));
    const row = closed.body.concierges.find((c: { id: string }) => c.id === id);
    expect(row?.deleted_at).toBeTruthy();

    // Le tableau de bord admin (« fiches en attente ») ne la compte plus non plus.
    const statsAfter = (await api().get('/api/admin/stats').set(auth(admin.token))).body;
    expect(statsAfter.pending).toBe(statsBefore.pending - 1);

    // Une décision sur une fiche fermée reste refusée (410).
    expect((await api().post(`/api/concierges/${id}/approve`).set(auth(admin.token))).status).toBe(410);
  });
});
