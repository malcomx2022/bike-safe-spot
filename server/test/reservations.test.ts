import { describe, it, expect } from 'vitest';
import { api, signup, auth, createApprovedConcierge, window } from './helpers.js';

describe('reservations', () => {
  it('filters by concierge without widening what a scope may see', async () => {
    const a = await createApprovedConcierge(3);
    const b = await createApprovedConcierge(3);
    const cyclist = await signup('cyclist');
    const first = await api()
      .post('/api/reservations')
      .set(auth(cyclist.token))
      .send({ concierge_id: a.concierge.id, ...window(900) });
    await api()
      .post('/api/reservations')
      .set(auth(cyclist.token))
      .send({ concierge_id: b.concierge.id, ...window(901) });

    const mine = await api()
      .get('/api/reservations')
      .query({ scope: 'mine', concierge_id: a.concierge.id })
      .set(auth(cyclist.token));
    expect(mine.body.map((r: any) => r.id)).toEqual([first.body.id]);

    // Un propriétaire qui demande la conciergerie d'un autre n'obtient rien :
    // le filtre s'ajoute au scope, il ne le remplace pas.
    const poaching = await api()
      .get('/api/reservations')
      .query({ scope: 'owner', concierge_id: b.concierge.id })
      .set(auth(a.owner.token));
    expect(poaching.status).toBe(200);
    expect(poaching.body).toHaveLength(0);
  });

  it('computes the price server-side and ignores a client-supplied amount', async () => {
    const { concierge } = await createApprovedConcierge(2);
    const cyclist = await signup('cyclist');
    const w = window(1); // 2 hours at 2€/h = 4€
    const res = await api()
      .post('/api/reservations')
      .set(auth(cyclist.token))
      .send({ concierge_id: concierge.id, total_amount: 0.01, ...w });
    expect(res.status).toBe(201);
    expect(res.body.total_amount).toBe(4);
    expect(res.body.status).toBe('pending');
  });

  it('prevents overbooking beyond capacity on overlapping windows', async () => {
    const { concierge } = await createApprovedConcierge(1);
    const a = await signup('cyclist');
    const b = await signup('cyclist');
    const base = window(2, 10, 2); // 10:00–12:00

    const first = await api().post('/api/reservations').set(auth(a.token)).send({ concierge_id: concierge.id, ...base });
    expect(first.status).toBe(201);

    // overlapping 11:00–13:00 -> full
    const overlap = await api()
      .post('/api/reservations')
      .set(auth(b.token))
      .send({ concierge_id: concierge.id, ...window(2, 11, 2) });
    expect(overlap.status).toBe(409);

    // disjoint 12:00–14:00 -> ok
    const disjoint = await api()
      .post('/api/reservations')
      .set(auth(b.token))
      .send({ concierge_id: concierge.id, ...window(2, 12, 2) });
    expect(disjoint.status).toBe(201);
  });

  it('reports availability for a window', async () => {
    const { concierge } = await createApprovedConcierge(2);
    const cyclist = await signup('cyclist');
    const w = window(3, 10, 2);

    const before = await api().get(`/api/concierges/${concierge.id}/availability`).query({
      start: w.start_date,
      end: w.end_date,
    });
    expect(before.body.available).toBe(2);

    await api().post('/api/reservations').set(auth(cyclist.token)).send({ concierge_id: concierge.id, ...w });

    const after = await api().get(`/api/concierges/${concierge.id}/availability`).query({
      start: w.start_date,
      end: w.end_date,
    });
    expect(after.body.booked).toBe(1);
    expect(after.body.available).toBe(1);
  });

  it('lets a cyclist cancel a pending reservation, freeing the slot', async () => {
    const { concierge } = await createApprovedConcierge(1);
    const a = await signup('cyclist');
    const w = window(4, 10, 2);
    const created = await api().post('/api/reservations').set(auth(a.token)).send({ concierge_id: concierge.id, ...w });
    const cancel = await api().post(`/api/reservations/${created.body.id}/cancel`).set(auth(a.token));
    expect(cancel.status).toBe(200);
    expect(cancel.body.status).toBe('cancelled');

    const avail = await api().get(`/api/concierges/${concierge.id}/availability`).query({
      start: w.start_date,
      end: w.end_date,
    });
    expect(avail.body.available).toBe(1);
  });
});
