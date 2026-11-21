import { describe, it, expect } from 'vitest';
import { api, signup, auth, createApprovedConcierge, window } from './helpers.js';
import { prisma } from '../src/prisma.js';

describe('public reviews privacy', () => {
  it('never exposes the cyclist email (or any secret) on the public list', async () => {
    const { concierge } = await createApprovedConcierge(2);
    const cyclist = await signup('cyclist');

    const created = await api()
      .post('/api/reservations')
      .set(auth(cyclist.token))
      .send({ concierge_id: concierge.id, ...window(400) });
    expect(created.status).toBe(201);

    // The review workflow itself is covered elsewhere; here we only need a review row.
    await prisma.reservation.update({
      where: { id: created.body.id },
      data: { status: 'completed', paymentStatus: 'paid' },
    });
    await prisma.review.create({
      data: {
        reservationId: created.body.id,
        conciergeId: concierge.id,
        cyclistId: cyclist.userId,
        rating: 5,
        comment: 'Très bien',
      },
    });

    const res = await api().get('/api/reviews').query({ concierge_id: concierge.id });
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].cyclist_name).toBeTruthy();
    expect(res.body[0].cyclist_email).toBeUndefined();
    // Belt and braces: the address must not appear anywhere in the public payload.
    expect(JSON.stringify(res.body)).not.toContain(cyclist.email);
  });
});
