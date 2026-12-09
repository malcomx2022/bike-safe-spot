import { describe, it, expect } from 'vitest';
import { api, signup, auth, createApprovedConcierge, window, endServices } from './helpers.js';
import { prisma } from '../src/prisma.js';

/**
 * Q-1 — accès concurrents : chaque écriture d'argent ou de place ne doit se produire
 * qu'une fois, et le perdant d'une course reçoit une réponse nette, jamais une 500.
 */
describe('concurrent access (Q-1)', () => {
  it('gives the last spot to exactly one of two simultaneous bookings', async () => {
    const { concierge } = await createApprovedConcierge(1);
    const [a, b] = await Promise.all([signup('cyclist'), signup('cyclist')]);
    const w = window(500);

    const results = await Promise.all(
      [a, b].map((c) => api().post('/api/reservations').set(auth(c.token)).send({ concierge_id: concierge.id, ...w })),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);

    const rows = await prisma.reservation.findMany({ where: { conciergeId: concierge.id } });
    expect(rows).toHaveLength(1);
  });

  it('books every simultaneous request while room is left', async () => {
    const { concierge } = await createApprovedConcierge(4);
    const cyclists = await Promise.all([1, 2, 3].map(() => signup('cyclist')));
    const w = window(501);

    const results = await Promise.all(
      cyclists.map((c) => api().post('/api/reservations').set(auth(c.token)).send({ concierge_id: concierge.id, ...w })),
    );
    // Un conflit de sérialisation n'est pas un refus : la demande est rejouée.
    expect(results.map((r) => r.status)).toEqual([201, 201, 201]);
    expect(await prisma.reservation.count({ where: { conciergeId: concierge.id } })).toBe(3);
  });

  it('settles a reservation once when /confirm is called twice at the same time', async () => {
    const { concierge } = await createApprovedConcierge(2);
    const cyclist = await signup('cyclist');
    const created = await api()
      .post('/api/reservations')
      .set(auth(cyclist.token))
      .send({ concierge_id: concierge.id, ...window(502) });

    const [first, second] = await Promise.all([
      api().post(`/api/payments/${created.body.id}/confirm`).set(auth(cyclist.token)),
      api().post(`/api/payments/${created.body.id}/confirm`).set(auth(cyclist.token)),
    ]);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(first.body.payment_status).toBe('paid');
    expect(second.body.payment_status).toBe('paid');

    // Une seule commission, une seule série d'écritures au grand-livre.
    const commissions = await prisma.commission.findMany({ where: { reservationId: created.body.id } });
    expect(commissions).toHaveLength(1);
    // Témoin : une réservation identique réglée par un seul appel.
    const control = await api()
      .post('/api/reservations')
      .set(auth(cyclist.token))
      .send({ concierge_id: concierge.id, ...window(504) });
    await api().post(`/api/payments/${control.body.id}/confirm`).set(auth(cyclist.token));
    const entries = (reservationId: string) => prisma.ledgerEntry.count({ where: { reservationId } });
    expect(await entries(created.body.id)).toBeGreaterThan(0);
    expect(await entries(created.body.id)).toBe(await entries(control.body.id));
  });

  it('disburses a payout once when it is processed twice at the same time', async () => {
    const { concierge, owner, admin } = await createApprovedConcierge(2);
    const cyclist = await signup('cyclist');
    const created = await api()
      .post('/api/reservations')
      .set(auth(cyclist.token))
      .send({ concierge_id: concierge.id, ...window(503) });
    await api().post(`/api/payments/${created.body.id}/confirm`).set(auth(cyclist.token));
    await endServices(owner.userId);
    const run = await api().post('/api/payouts/run').set(auth(admin.token)).send({});
    const payout = run.body.payouts.find((p: { owner_id: string }) => p.owner_id === owner.userId);

    const results = await Promise.all([
      api().post(`/api/payouts/${payout.id}/process`).set(auth(admin.token)),
      api().post(`/api/payouts/${payout.id}/process`).set(auth(admin.token)),
    ]);
    // Un seul appel réclame le lot ; l'autre est refusé sans rien verser.
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status >= 500)).toHaveLength(0);

    const after = await prisma.payout.findUnique({ where: { id: payout.id } });
    expect(after?.status).toBe('paid');
    expect(after?.attempts).toBe(1);
    // Une seule écriture de versement au grand-livre (une ligne « owner_paid »), pas deux.
    expect(await prisma.ledgerEntry.count({ where: { payoutId: payout.id, account: 'owner_paid' } })).toBe(1);
  });
});
