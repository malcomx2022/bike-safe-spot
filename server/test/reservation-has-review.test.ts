import { describe, it, expect } from 'vitest';
import { prisma } from '../src/prisma.js';
import { api, signup, auth, createApprovedConcierge, window } from './helpers.js';

/** Réservation payée puis marquée terminée, seul état où un avis est recevable. */
async function completedReservation(conciergeId: string, cyclistToken: string, dayOffset: number) {
  const created = await api()
    .post('/api/reservations')
    .set(auth(cyclistToken))
    .send({ concierge_id: conciergeId, ...window(dayOffset) });
  expect(created.status).toBe(201);
  await api().post(`/api/payments/${created.body.id}/confirm`).set(auth(cyclistToken));
  await prisma.reservation.update({ where: { id: created.body.id }, data: { status: 'completed' } });
  return created.body.id;
}

const mine = async (token: string) => {
  const res = await api().get('/api/reservations').query({ scope: 'mine' }).set(auth(token));
  expect(res.status).toBe(200);
  return res.body;
};

describe('réservations — présence d’un avis', () => {
  it('dit si un avis existe, sans une requête par ligne', async () => {
    const { concierge } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const noted = await completedReservation(concierge.id, cyclist.token, 300);
    await completedReservation(concierge.id, cyclist.token, 301);

    const posted = await api()
      .post('/api/reviews')
      .set(auth(cyclist.token))
      .send({ reservation_id: noted, rating: 5, comment: 'Accueil impeccable, vélo bien rangé.' });
    expect(posted.status).toBe(201);

    // « Mes réservations » interrogeait /reviews/can-review une fois par
    // réservation terminée : douze requêtes pour douze cartes.
    const list = await mine(cyclist.token);
    const flags = Object.fromEntries(list.map((r: { id: string; has_review: boolean }) => [r.id, r.has_review]));
    expect(flags[noted]).toBe(true);
    expect(Object.values(flags).filter((v) => v === false).length).toBeGreaterThan(0);
  });

  it('expose le drapeau aussi sur une réservation seule', async () => {
    const { concierge } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const id = await completedReservation(concierge.id, cyclist.token, 310);

    const before = await api().get(`/api/reservations/${id}`).set(auth(cyclist.token));
    expect(before.body.has_review).toBe(false);

    await api()
      .post('/api/reviews')
      .set(auth(cyclist.token))
      .send({ reservation_id: id, rating: 4, comment: 'Bon emplacement, un peu difficile à trouver.' });

    const after = await api().get(`/api/reservations/${id}`).set(auth(cyclist.token));
    expect(after.body.has_review).toBe(true);
  });

  it('reste cohérent avec /reviews/can-review', async () => {
    const { concierge } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const id = await completedReservation(concierge.id, cyclist.token, 320);

    const detail = await api().get(`/api/reservations/${id}`).set(auth(cyclist.token));
    const can = await api().get(`/api/reviews/can-review/${id}`).set(auth(cyclist.token));
    // Le drapeau remplace l'appel côté client : les deux doivent s'accorder.
    expect(detail.body.has_review).toBe(!can.body.canReview);
  });

  it('ne fuite pas les réservations d’autrui', async () => {
    const { concierge } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const other = await signup('cyclist');
    const id = await completedReservation(concierge.id, cyclist.token, 330);

    const denied = await api().get(`/api/reservations/${id}`).set(auth(other.token));
    expect(denied.status).toBe(403);
  });
});
