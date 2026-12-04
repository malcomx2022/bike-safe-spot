import { describe, it, expect } from 'vitest';
import { api, signup, auth, createApprovedConcierge, window } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { DISPUTES_PAGE_MAX } from '../src/routes/disputes.js';

// Litiges ouverts directement en base : seul le listage est testé ici.
async function seedDisputes(conciergeId: string, statuses: ('open' | 'resolved' | 'rejected')[], base: number) {
  const cyclist = await signup('cyclist');
  for (const [i, status] of statuses.entries()) {
    const r = await api()
      .post('/api/reservations')
      .set(auth(cyclist.token))
      .send({ concierge_id: conciergeId, ...window(base + i) });
    await prisma.dispute.create({
      data: { reservationId: r.body.id, cyclistId: cyclist.userId, reason: `Litige ${i}`, status },
    });
  }
  return cyclist;
}

describe('GET /disputes — pagination', () => {
  it('pagine, filtre ouverts / traités et compte chaque onglet', async () => {
    const { concierge, owner } = await createApprovedConcierge(20);
    const cyclist = await seedDisputes(concierge.id, ['open', 'open', 'open', 'resolved', 'rejected'], 600);

    const page1 = await api().get('/api/disputes').query({ scope: 'mine', limit: 2 }).set(auth(cyclist.token));
    expect(page1.status).toBe(200);
    expect(page1.body).toMatchObject({ total: 5, limit: 2, offset: 0, counts: { open: 3, closed: 2 } });
    expect(page1.body.disputes).toHaveLength(2);

    const page3 = await api().get('/api/disputes').query({ scope: 'mine', limit: 2, offset: 4 }).set(auth(cyclist.token));
    expect(page3.body.disputes).toHaveLength(1);
    // Les pages ne se recouvrent pas et couvrent tout.
    const page2 = await api().get('/api/disputes').query({ scope: 'mine', limit: 2, offset: 2 }).set(auth(cyclist.token));
    const ids = [...page1.body.disputes, ...page2.body.disputes, ...page3.body.disputes].map((d: { id: string }) => d.id);
    expect(new Set(ids).size).toBe(5);

    const closed = await api().get('/api/disputes').query({ scope: 'owner', status: 'closed' }).set(auth(owner.token));
    expect(closed.body.total).toBe(2);
    expect(closed.body.disputes.map((d: { status: string }) => d.status).sort()).toEqual(['rejected', 'resolved']);
    expect(closed.body.counts).toEqual({ open: 3, closed: 2 });
    const open = await api().get('/api/disputes').query({ scope: 'owner', status: 'open' }).set(auth(owner.token));
    expect(open.body.total).toBe(3);
  });

  it('borne la taille de page et refuse un statut inconnu', async () => {
    const cyclist = await signup('cyclist');
    const huge = await api().get('/api/disputes').query({ scope: 'mine', limit: 10_000 }).set(auth(cyclist.token));
    expect(huge.body.limit).toBe(DISPUTES_PAGE_MAX);
    const bad = await api().get('/api/disputes').query({ scope: 'mine', status: 'nimporte' }).set(auth(cyclist.token));
    expect(bad.status).toBe(400);
  });
});
