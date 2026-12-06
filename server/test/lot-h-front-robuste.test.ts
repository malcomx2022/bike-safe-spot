import { describe, it, expect } from 'vitest';

// Lot H — un total affiché n'est jamais sommé sur une liste plafonnée :
// H4. pénalités paginées, reste dû calculé en base (`due_total`) ;
// H5. `GET /reservations/counts` : mêmes filtres que la liste, comptes en base.
import { api, signup, auth, createApprovedConcierge } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { PENALTIES_PAGE_MAX } from '../src/routes/penalties.js';

const reservationRow = (cyclistId: string, conciergeId: string, day: number, status: string) => ({
  cyclistId,
  conciergeId,
  startDate: new Date(Date.UTC(2032, 0, 1 + day, 9)),
  endDate: new Date(Date.UTC(2032, 0, 1 + day, 11)),
  totalAmount: 4,
  status,
  paymentStatus: status === 'pending' || status === 'cancelled' ? 'pending' : 'paid',
  bookedHourlyRate: 2,
  bookedDailyRate: 15,
  bookedCancellationCutoffHours: 24,
  bookedCancellationFeeRate: 0,
});

describe('Lot H — totaux calculés par le serveur', () => {
  it('H4 — pagine les pénalités et calcule le reste dû sur tout le périmètre', async () => {
    const { concierge, owner, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const amounts = [10, 12, 15];
    const penalties = [];
    for (const [i, amount] of amounts.entries()) {
      const r = await prisma.reservation.create({ data: reservationRow(cyclist.userId, concierge.id, 40 + i, 'cancelled') });
      penalties.push(await prisma.hostPenalty.create({ data: { ownerId: owner.userId, reservationId: r.id, amount } }));
    }
    // Une pénalité remise ne compte pas ; une part déjà compensée est déduite du reste dû.
    await prisma.hostPenalty.update({ where: { id: penalties[2].id }, data: { status: 'waived', waivedAt: new Date() } });
    const payout = await prisma.payout.create({
      data: { ownerId: owner.userId, amount: 1, commissionCount: 0, status: 'paid', reference: `PO-H-${owner.userId.slice(0, 8)}`, periodStart: new Date(), periodEnd: new Date() },
    });
    await prisma.hostPenaltyOffset.create({ data: { penaltyId: penalties[1].id, payoutId: payout.id, amount: 5 } });

    const first = await api().get('/api/penalties').query({ limit: 2 }).set(auth(owner.token));
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ total: 3, limit: 2, offset: 0, due_total: 17 });
    expect(first.body.penalties).toHaveLength(2);
    const second = await api().get('/api/penalties').query({ limit: 2, offset: 2 }).set(auth(owner.token));
    expect(second.body.penalties).toHaveLength(1);
    // Le reste dû ne dépend ni de la page ni du filtre de statut.
    expect(second.body.due_total).toBe(17);
    const waived = await api().get('/api/penalties').query({ status: 'waived' }).set(auth(owner.token));
    expect(waived.body).toMatchObject({ total: 1, due_total: 17 });

    // Limite plafonnée ; périmètre admin réservé (403).
    const capped = await api().get('/api/penalties').query({ scope: 'admin', limit: 100_000 }).set(auth(admin.token));
    expect(capped.body.limit).toBe(PENALTIES_PAGE_MAX);
    expect((await api().get('/api/penalties').query({ scope: 'admin' }).set(auth(owner.token))).status).toBe(403);
  });

  it('H5 — compte en base les réservations que la liste plafonnée ne renvoie pas', async () => {
    const { concierge, owner } = await createApprovedConcierge(5);
    const other = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const statuses = ['confirmed', 'confirmed', 'in_progress', 'completed', 'completed', 'completed', 'cancelled'];
    await prisma.reservation.createMany({
      data: statuses.map((st, i) => reservationRow(cyclist.userId, concierge.id, i, st)),
    });
    await prisma.reservation.create({ data: reservationRow(cyclist.userId, other.concierge.id, 1, 'confirmed') });

    const counts = await api()
      .get('/api/reservations/counts')
      .query({ scope: 'owner', concierge_id: concierge.id })
      .set(auth(owner.token));
    expect(counts.status).toBe(200);
    expect(counts.body).toEqual({
      total: 7,
      by_status: { confirmed: 2, in_progress: 1, completed: 3, cancelled: 1 },
      limit: 500,
    });

    // Mêmes filtres que la liste : statut et fenêtre.
    const filtered = await api()
      .get('/api/reservations/counts')
      .query({ scope: 'owner', concierge_id: concierge.id, status: 'completed,cancelled', from: new Date(Date.UTC(2032, 0, 5)).toISOString() })
      .set(auth(owner.token));
    expect(filtered.body.total).toBe(3); // jours 4 à 6 : deux terminées et l'annulée
    const list = await api()
      .get('/api/reservations')
      .query({ scope: 'owner', concierge_id: concierge.id, status: 'completed,cancelled', from: new Date(Date.UTC(2032, 0, 5)).toISOString() })
      .set(auth(owner.token));
    expect(list.body).toHaveLength(filtered.body.total);

    // Le périmètre reste seul juge des droits : un autre hôte ne compte rien de ce site.
    const foreign = await api()
      .get('/api/reservations/counts')
      .query({ scope: 'owner', concierge_id: concierge.id })
      .set(auth(other.owner.token));
    expect(foreign.body.total).toBe(0);
    expect((await api().get('/api/reservations/counts').query({ scope: 'admin' }).set(auth(owner.token))).status).toBe(403);
    expect((await api().get('/api/reservations/counts').query({ scope: 'owner' }).set(auth(cyclist.token))).status).toBe(403);
    expect((await api().get('/api/reservations/counts').query({ from: 'pas-une-date' }).set(auth(cyclist.token))).status).toBe(400);
  });
});
