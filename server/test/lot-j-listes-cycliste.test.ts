import { describe, it, expect } from 'vitest';
import { api, signup, auth, createApprovedConcierge, window } from './helpers.js';
import { prisma } from '../src/prisma.js';

// Lot J : listes du cycliste au-delà du plafond — pagination (`offset`) et volets de paiement
// (`payment=due|history|disputable`) calculés en base, partagés par la liste et ses comptes.

type Account = Awaited<ReturnType<typeof signup>>;

async function book(conciergeId: string, cyclist: Account, dayOffset: number) {
  const r = await api()
    .post('/api/reservations')
    .set(auth(cyclist.token))
    .send({ concierge_id: conciergeId, ...window(dayOffset) });
  expect(r.status).toBe(201);
  return r.body.id as string;
}

const pay = (cyclist: Account, id: string) => api().post(`/api/payments/${id}/confirm`).set(auth(cyclist.token));

const list = (cyclist: Account, query: Record<string, string | number>) =>
  api().get('/api/reservations').query({ scope: 'mine', ...query }).set(auth(cyclist.token));

const ids = (body: { id: string }[]) => body.map((r) => r.id).sort();

describe('Lot J — listes du cycliste', () => {
  it('pagine par offset sans doublon ni trou, dans l’ordre du plus récent', async () => {
    const { concierge } = await createApprovedConcierge(10);
    const cyclist = await signup('cyclist');
    const created: string[] = [];
    for (let i = 0; i < 5; i++) created.push(await book(concierge.id, cyclist, 700 + i));

    const first = await list(cyclist, { limit: 2 });
    const second = await list(cyclist, { limit: 2, offset: 2 });
    const third = await list(cyclist, { limit: 2, offset: 4 });
    const seen = [...first.body, ...second.body, ...third.body].map((r: { id: string }) => r.id);
    expect(seen).toEqual([...created].reverse());
    expect((await list(cyclist, { limit: 2, offset: 6 })).body).toEqual([]);
  });

  it('refuse un offset invalide et un volet inconnu (400)', async () => {
    const cyclist = await signup('cyclist');
    expect((await list(cyclist, { offset: -1 })).status).toBe(400);
    expect((await list(cyclist, { offset: 'abc' })).status).toBe(400);
    expect((await list(cyclist, { payment: 'all' })).status).toBe(400);
    // Une clé héritée d'Object.prototype n'est pas un volet.
    expect((await list(cyclist, { payment: 'toString' })).status).toBe(400);
    const counts = await api().get('/api/reservations/counts').query({ scope: 'mine', payment: 'nope' }).set(auth(cyclist.token));
    expect(counts.status).toBe(400);
  });

  it('sépare « à payer », l’historique et les réservations contestables, avec les mêmes comptes', async () => {
    const { concierge } = await createApprovedConcierge(10);
    const cyclist = await signup('cyclist');
    const unpaid = await book(concierge.id, cyclist, 710);
    const paid = await book(concierge.id, cyclist, 711);
    await pay(cyclist, paid);
    const cancelled = await book(concierge.id, cyclist, 712);
    await api().post(`/api/reservations/${cancelled}/cancel`).set(auth(cyclist.token));
    // Dépassement dû sur une réservation réglée : à payer ET dans l'historique.
    const overstay = await book(concierge.id, cyclist, 713);
    await pay(cyclist, overstay);
    await prisma.reservation.update({
      where: { id: overstay },
      data: { status: 'completed', overstayAmount: 4, overstayHours: 2, overstayStatus: 'pending' },
    });
    const refunded = await book(concierge.id, cyclist, 714);
    await pay(cyclist, refunded);
    await prisma.reservation.update({ where: { id: refunded }, data: { paymentStatus: 'refunded', status: 'cancelled' } });

    expect(ids((await list(cyclist, { payment: 'due' })).body)).toEqual([unpaid, overstay].sort());
    expect(ids((await list(cyclist, { payment: 'history' })).body)).toEqual([paid, overstay, refunded].sort());
    expect(ids((await list(cyclist, { payment: 'disputable' })).body)).toEqual([paid, overstay].sort());

    const count = (payment: string) =>
      api().get('/api/reservations/counts').query({ scope: 'mine', payment }).set(auth(cyclist.token));
    expect((await count('due')).body.total).toBe(2);
    expect((await count('history')).body.total).toBe(3);
    expect((await count('disputable')).body.total).toBe(2);
  });

  it('ne sort jamais du périmètre : le volet s’ajoute au scope, sans l’élargir', async () => {
    const { concierge } = await createApprovedConcierge(10);
    const owner = await signup('cyclist');
    const other = await signup('cyclist');
    const mine = await book(concierge.id, owner, 720);
    await pay(owner, mine);
    const theirs = await book(concierge.id, other, 721);
    await pay(other, theirs);

    expect(ids((await list(owner, { payment: 'history' })).body)).toEqual([mine]);
    // Un cycliste ne lit pas le périmètre hôte ou admin, volet ou non.
    expect((await list(owner, { scope: 'admin', payment: 'history' })).status).toBe(403);
    expect((await list(owner, { scope: 'owner', payment: 'due' })).status).toBe(403);
  });
});
