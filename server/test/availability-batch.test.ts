import { describe, it, expect, beforeAll } from 'vitest';
import { api, signup, auth, createApprovedConcierge, window } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { ensurePassPlans } from '../src/passPlans.js';
import { AVAILABILITY_BATCH_MAX } from '../src/availability.js';

const single = (id: string, start: string, end: string) =>
  api().get(`/api/concierges/${id}/availability`).query({ start, end });
const batch = (ids: string[], start: string, end: string) =>
  api().get('/api/concierges/availability').query({ ids: ids.join(','), start, end });

describe('GET /concierges/availability — plusieurs sites en une requête', () => {
  beforeAll(async () => {
    await ensurePassPlans();
  });

  it('rend, site par site, exactement ce que rend la route individuelle', async () => {
    const a = await createApprovedConcierge(5);
    const b = await createApprovedConcierge(3);
    const c = await createApprovedConcierge(2);
    const w = window(520);

    // Site A : deux réservations actives et une annulée (qui ne compte pas).
    for (const i of [0, 1, 2]) {
      const cyclist = await signup('cyclist');
      const r = await api().post('/api/reservations').set(auth(cyclist.token)).send({ concierge_id: a.concierge.id, ...w });
      expect(r.status).toBe(201);
      if (i === 2) await prisma.reservation.update({ where: { id: r.body.id }, data: { status: 'cancelled' } });
    }
    // Site B : un blocage de deux places par l'hôte.
    await prisma.capacityBlock.create({
      data: { conciergeId: b.concierge.id, startDate: new Date(w.start_date), endDate: new Date(w.end_date), spots: 2, createdById: b.owner.userId },
    });

    const res = await batch([a.concierge.id, b.concierge.id, c.concierge.id], w.start_date, w.end_date);
    expect(res.status).toBe(200);
    for (const site of [a, b, c]) {
      const one = await single(site.concierge.id, w.start_date, w.end_date);
      expect(res.body[site.concierge.id]).toEqual(one.body);
    }
    expect(res.body[a.concierge.id]).toMatchObject({ booked: 2, blocked: 0, available: 3 });
    expect(res.body[b.concierge.id]).toMatchObject({ booked: 0, blocked: 2, available: 1 });
    expect(res.body[c.concierge.id]).toMatchObject({ booked: 0, blocked: 0, available: 2 });
  });

  it('compte un pass en attente de paiement comme une place retenue', async () => {
    const site = await createApprovedConcierge(4);
    const cyclist = await signup('cyclist');
    const plan = await prisma.passPlan.findFirstOrThrow({ where: { code: 'monthly' } });
    await prisma.pass.create({ data: { userId: cyclist.userId, planId: plan.id, conciergeId: site.concierge.id, status: 'pending' } });

    const start = new Date(Date.now() + 3600_000).toISOString();
    const end = new Date(Date.now() + 2 * 3600_000).toISOString();
    const res = await batch([site.concierge.id], start, end);
    const one = await single(site.concierge.id, start, end);
    expect(res.body[site.concierge.id]).toEqual(one.body);
    expect(res.body[site.concierge.id]).toMatchObject({ booked: 1, available: 3 });
  });

  it('omet un identifiant inconnu et refuse une demande invalide', async () => {
    const site = await createApprovedConcierge(2);
    const w = window(521);
    const unknown = '00000000-0000-4000-8000-000000000000';
    const res = await batch([site.concierge.id, unknown], w.start_date, w.end_date);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body)).toEqual([site.concierge.id]);

    expect((await batch([], w.start_date, w.end_date)).status).toBe(400);
    expect((await batch(['pas-un-uuid'], w.start_date, w.end_date)).status).toBe(400);
    expect((await batch([site.concierge.id], w.end_date, w.start_date)).status).toBe(400);
    const tooMany = Array.from({ length: AVAILABILITY_BATCH_MAX + 1 }, (_, i) =>
      `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    );
    expect((await batch(tooMany, w.start_date, w.end_date)).status).toBe(400);
  });
});
