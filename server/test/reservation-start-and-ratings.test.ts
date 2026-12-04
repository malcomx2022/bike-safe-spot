import { describe, it, expect } from 'vitest';
import { api, signup, auth, createApprovedConcierge, window } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { RESERVATION_START_TOLERANCE_MINUTES } from '../src/routes/reservations.js';

const MIN = 60_000;
const HOUR = 60 * MIN;

const book = (token: string, conciergeId: string, start: number, hours = 2) =>
  api()
    .post('/api/reservations')
    .set(auth(token))
    .send({
      concierge_id: conciergeId,
      start_date: new Date(start).toISOString(),
      end_date: new Date(start + hours * HOUR).toISOString(),
    });

describe('POST /reservations — début déjà passé', () => {
  it('refuse un créneau commencé, accepte un léger retard', async () => {
    const { concierge } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');

    const late = await book(cyclist.token, concierge.id, Date.now() - 2 * HOUR);
    expect(late.status).toBe(400);
    expect(late.body.error).toBe('Le début de la réservation est déjà passé');

    const justOver = await book(cyclist.token, concierge.id, Date.now() - (RESERVATION_START_TOLERANCE_MINUTES + 1) * MIN);
    expect(justOver.status).toBe(400);

    const arriving = await book(cyclist.token, concierge.id, Date.now() - 5 * MIN);
    expect(arriving.status).toBe(201);
    const future = await book(cyclist.token, concierge.id, Date.now() + HOUR);
    expect(future.status).toBe(201);
  });
});

describe('GET /concierges — notes dans la liste', () => {
  it('sert la note moyenne et le nombre d’avis de chaque site, sans donnée du cycliste', async () => {
    const rated = await createApprovedConcierge(5);
    const unrated = await createApprovedConcierge(5);
    const ratings = [5, 4, 4];
    for (const [i, rating] of ratings.entries()) {
      const cyclist = await signup('cyclist');
      const r = await api()
        .post('/api/reservations')
        .set(auth(cyclist.token))
        .send({ concierge_id: rated.concierge.id, ...window(400 + i) });
      await prisma.reservation.update({ where: { id: r.body.id }, data: { status: 'completed' } });
      await prisma.review.create({
        data: { reservationId: r.body.id, conciergeId: rated.concierge.id, cyclistId: cyclist.userId, rating },
      });
    }

    const list = await api().get('/api/concierges');
    expect(list.status).toBe(200);
    const a = list.body.find((c: { id: string }) => c.id === rated.concierge.id);
    const b = list.body.find((c: { id: string }) => c.id === unrated.concierge.id);
    expect(a).toMatchObject({ average_rating: 4.3, review_count: 3 });
    expect(b).toMatchObject({ average_rating: null, review_count: 0 });
    expect(JSON.stringify(a)).not.toMatch(/cyclist|email/);
  });
});
