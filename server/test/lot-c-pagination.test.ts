import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { api, signup, auth, createApprovedConcierge, window, ADMIN_CODE, endServices } from './helpers.js';

async function bookAndPay(conciergeId: string, cyclistToken: string, w: { start_date: string; end_date: string }) {
  const created = await api().post('/api/reservations').set(auth(cyclistToken)).send({ concierge_id: conciergeId, ...w });
  await api().post(`/api/payments/${created.body.id}/confirm`).set(auth(cyclistToken));
  return created.body.id as string;
}

describe('lot C — listes admin paginées côté serveur', () => {
  it('GET /commissions/admin pagine, filtre et totalise en base', async () => {
    const { concierge, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    await bookAndPay(concierge.id, cyclist.token, window(400));
    await bookAndPay(concierge.id, cyclist.token, window(401));
    await bookAndPay(concierge.id, cyclist.token, window(402));

    const page1 = await api()
      .get('/api/commissions/admin')
      .query({ concierge_id: concierge.id, limit: 2 })
      .set(auth(admin.token));
    expect(page1.status).toBe(200);
    expect(page1.body.total).toBe(3);
    expect(page1.body.limit).toBe(2);
    expect(page1.body.commissions).toHaveLength(2);
    expect(page1.body.counts.all).toBe(3);
    expect(page1.body.counts.pending).toBe(3);
    // Totaux sur tout le périmètre filtré, pas sur la page.
    const sum = page1.body.totals.pending;
    const page2 = await api()
      .get('/api/commissions/admin')
      .query({ concierge_id: concierge.id, limit: 2, offset: 2 })
      .set(auth(admin.token));
    expect(page2.body.commissions).toHaveLength(1);
    const all = [...page1.body.commissions, ...page2.body.commissions];
    expect(new Set(all.map((c: { id: string }) => c.id)).size).toBe(3);
    const pageSum = all.reduce((s: number, c: { owner_payout_amount: number }) => s + Number(c.owner_payout_amount), 0);
    expect(sum).toBeCloseTo(pageSum, 2);
    expect(page1.body.totals.platform_revenue).toBeGreaterThan(0);

    const paid = await api()
      .get('/api/commissions/admin')
      .query({ concierge_id: concierge.id, status: 'paid' })
      .set(auth(admin.token));
    expect(paid.body.total).toBe(0);
    expect(paid.body.commissions).toHaveLength(0);

    // Plafond de taille de page.
    const capped = await api().get('/api/commissions/admin').query({ limit: 5000 }).set(auth(admin.token));
    expect(capped.body.limit).toBe(100);
  });

  it('GET /commissions/admin est réservé aux admins (403)', async () => {
    const owner = await signup('owner');
    const cyclist = await signup('cyclist');
    expect((await api().get('/api/commissions/admin').set(auth(owner.token))).status).toBe(403);
    expect((await api().get('/api/commissions/admin').set(auth(cyclist.token))).status).toBe(403);
    expect((await api().get('/api/commissions/admin')).status).toBe(401);
  });

  it('GET /admin/users pagine, cherche et filtre par rôle', async () => {
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    const tag = `lotc${randomUUID().slice(0, 8)}`;
    await signup('owner', { fullName: `Hôte ${tag} A` });
    await signup('owner', { fullName: `Hôte ${tag} B` });
    await signup('cyclist', { fullName: `Cycliste ${tag}` });

    const all = await api().get('/api/admin/users').query({ q: tag.toUpperCase() }).set(auth(admin.token));
    expect(all.status).toBe(200);
    expect(all.body.total).toBe(3);
    expect(all.body.active).toBeGreaterThanOrEqual(3);
    expect(all.body.users).toHaveLength(3);
    // Jamais de secret dans la ligne.
    expect(JSON.stringify(all.body)).not.toMatch(/password|totp_secret/i);

    const owners = await api().get('/api/admin/users').query({ q: tag, role: 'owner', limit: 1 }).set(auth(admin.token));
    expect(owners.body.total).toBe(2);
    expect(owners.body.users).toHaveLength(1);
    expect(owners.body.users[0].role).toBe('owner');
    const next = await api()
      .get('/api/admin/users')
      .query({ q: tag, role: 'owner', limit: 1, offset: 1 })
      .set(auth(admin.token));
    expect(next.body.users[0].id).not.toBe(owners.body.users[0].id);

    const none = await api().get('/api/admin/users').query({ q: `${tag}-absent` }).set(auth(admin.token));
    expect(none.body.total).toBe(0);
    expect(none.body.users).toEqual([]);
  });

  it('GET /admin/users est réservé aux admins (403)', async () => {
    const owner = await signup('owner');
    expect((await api().get('/api/admin/users').set(auth(owner.token))).status).toBe(403);
  });

  it('GET /payouts pagine et calcule le reste à verser en base', async () => {
    const { concierge, owner, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    await bookAndPay(concierge.id, cyclist.token, window(410));
    await endServices(owner.userId);
    await api().post('/api/payouts/run').set(auth(admin.token)).send({});

    const mine = await api().get('/api/payouts').query({ scope: 'owner', limit: 1 }).set(auth(owner.token));
    expect(mine.status).toBe(200);
    expect(mine.body.total).toBe(1);
    expect(mine.body.payouts).toHaveLength(1);
    expect(mine.body.due_count).toBe(1);
    expect(mine.body.due_total).toBeCloseTo(Number(mine.body.payouts[0].amount), 2);

    // Un autre hôte ne voit rien de ce lot.
    const other = await signup('owner');
    const theirs = await api().get('/api/payouts').query({ scope: 'owner' }).set(auth(other.token));
    expect(theirs.body).toMatchObject({ total: 0, payouts: [], due_total: 0, due_count: 0 });

    // Après versement, plus rien n'est dû.
    await api().post(`/api/payouts/${mine.body.payouts[0].id}/process`).set(auth(admin.token));
    const after = await api().get('/api/payouts').query({ scope: 'owner' }).set(auth(owner.token));
    expect(after.body.due_count).toBe(0);
    expect(after.body.due_total).toBe(0);

    const adminList = await api().get('/api/payouts').query({ scope: 'admin', limit: 500 }).set(auth(admin.token));
    expect(adminList.body.limit).toBe(100);
  });

  it('GET /payouts?scope=admin est refusé à un hôte (403)', async () => {
    const owner = await signup('owner');
    expect((await api().get('/api/payouts').query({ scope: 'admin' }).set(auth(owner.token))).status).toBe(403);
  });
});

describe('lot D — route de commissions non bornée retirée', () => {
  it('GET /commissions n’existe plus : /commissions/mine et /commissions/admin la remplacent', async () => {
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    expect((await api().get('/api/commissions').query({ scope: 'admin' }).set(auth(admin.token))).status).toBe(404);
  });

  it('GET /commissions/admin filtre les ventes d’une réservation', async () => {
    const { concierge, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const target = await bookAndPay(concierge.id, cyclist.token, window(420));
    await bookAndPay(concierge.id, cyclist.token, window(421));

    const res = await api().get('/api/commissions/admin').query({ reservation_id: target }).set(auth(admin.token));
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect(res.body.commissions[0].reservation_id).toBe(target);
  });
});
