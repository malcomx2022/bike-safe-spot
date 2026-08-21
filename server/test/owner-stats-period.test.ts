import { describe, it, expect } from 'vitest';
import { prisma } from '../src/prisma.js';
import { api, signup, auth, createApprovedConcierge, window, pinCommissionRate } from './helpers.js';

async function paidReservation(conciergeId: string, cyclistToken: string, dayOffset: number) {
  const created = await api()
    .post('/api/reservations')
    .set(auth(cyclistToken))
    .send({ concierge_id: conciergeId, ...window(dayOffset) });
  expect(created.status).toBe(201);
  const paid = await api().post(`/api/payments/${created.body.id}/confirm`).set(auth(cyclistToken));
  expect(paid.status).toBe(200);
  return created.body.id;
}

const stats = async (token: string, months?: number) => {
  const res = await api()
    .get('/api/owner/stats')
    .query(months ? { months } : {})
    .set(auth(token));
  expect(res.status).toBe(200);
  return res.body;
};

/** Antidate une réservation et sa commission, pour sortir de la fenêtre courte. */
async function backdate(reservationId: string, when: Date) {
  await prisma.reservation.update({ where: { id: reservationId }, data: { createdAt: when } });
  await prisma.commission.updateMany({ where: { reservationId }, data: { createdAt: when } });
}

describe('owner stats — period scope', () => {
  it('borne les KPI à la période, comme les courbes', async () => {
    await pinCommissionRate(0.15);
    const { concierge, owner } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const old = await paidReservation(concierge.id, cyclist.token, 800);
    await paidReservation(concierge.id, cyclist.token, 801);
    await backdate(old, new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 5, 15)));

    const short = await stats(owner.token, 1);
    const long = await stats(owner.token, 12);

    // Le sélecteur ne bornait que les deux courbes : le KPI affichait le cumul
    // de tout l'historique au-dessus d'une courbe qui n'en montrait qu'une part.
    expect(short.totals.net_earned).toBeLessThan(long.totals.net_earned);
    expect(short.totals.reservations_total).toBe(1);
    expect(long.totals.reservations_total).toBe(2);
  });

  it('fait correspondre chaque KPI à la somme de sa courbe', async () => {
    const { concierge, owner } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    await paidReservation(concierge.id, cyclist.token, 810);
    await paidReservation(concierge.id, cyclist.token, 811);

    for (const months of [1, 3, 12]) {
      const body = await stats(owner.token, months);
      const curve = Math.round(body.monthly.reduce((s: number, m: { revenue: number }) => s + m.revenue, 0) * 100) / 100;
      const bookings = body.monthly.reduce((s: number, m: { reservations: number }) => s + m.reservations, 0);
      expect(curve).toBeCloseTo(body.totals.net_earned, 2);
      expect(bookings).toBe(body.totals.reservations_total);
      expect(body.monthly).toHaveLength(months);
    }
  });

  it('borne aussi la répartition par statut et le revenu par conciergerie', async () => {
    const { concierge, owner } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const old = await paidReservation(concierge.id, cyclist.token, 820);
    await backdate(old, new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 5, 15)));

    const short = await stats(owner.token, 1);
    const long = await stats(owner.token, 12);
    expect(Object.values(short.reservations_by_status).reduce((a: number, b) => a + Number(b), 0)).toBe(0);
    expect(short.per_concierge).toHaveLength(0);
    expect(long.per_concierge).toHaveLength(1);
  });
});

describe('owner stats — amounts', () => {
  it('compte le solde dû à ce jour, hors période et sans soustraction', async () => {
    const { concierge, owner, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const first = await paidReservation(concierge.id, cyclist.token, 830);
    await api().post('/api/payouts/run').set(auth(admin.token)).send({ auto_process: true });
    await paidReservation(concierge.id, cyclist.token, 831);
    await api()
      .post(`/api/payments/${first}/refund`)
      .set(auth(admin.token))
      .send({ reason: 'Incident sur place, remboursement total' });

    const body = await stats(owner.token, 12);
    const mine = await api().get('/api/commissions/mine').set(auth(owner.token));

    // `max(0, net_earned - paid_out)` affichait 0 € dès qu'un remboursement
    // suivait un versement : le propriétaire lisait « rien en attente » alors
    // qu'une commission lui restait due.
    expect(body.balance.pending_payout).toBeGreaterThan(0);
    expect(body.balance.pending_payout).toBeCloseTo(mine.body.totals.pending, 2);
  });

  it('donne le net du propriétaire par conciergerie, remboursements exclus', async () => {
    const { concierge, owner, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    await paidReservation(concierge.id, cyclist.token, 840);
    const refunded = await paidReservation(concierge.id, cyclist.token, 841);
    await api()
      .post(`/api/payments/${refunded}/refund`)
      .set(auth(admin.token))
      .send({ reason: 'Conciergerie fermée le jour de la réservation' });

    const body = await stats(owner.token, 12);
    const line = body.per_concierge.find((c: { concierge_id: string }) => c.concierge_id === concierge.id);
    // La carte affichait le brut encaissé sous le titre « Revenu », juste sous
    // un KPI « Revenu net » : deux grandeurs différentes sous le même mot.
    expect(line.revenue).toBeLessThan(line.gross);
    expect(line.revenue).toBeCloseTo(body.totals.net_earned, 2);
  });

  it('compte une réservation partiellement remboursée', async () => {
    const { concierge, owner, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const reservation = await paidReservation(concierge.id, cyclist.token, 850);
    // Un remboursement partiel laisse la commission active : l'ancien filtre
    // `payment_status = 'paid'` faisait pourtant disparaître la ligne.
    await prisma.reservation.update({
      where: { id: reservation },
      data: { paymentStatus: 'partially_refunded' },
    });

    const body = await stats(owner.token, 12);
    expect(body.totals.net_earned).toBeGreaterThan(0);
    expect(body.per_concierge).toHaveLength(1);
    expect(body.per_concierge[0].revenue).toBeCloseTo(body.totals.net_earned, 2);
  });

  it('expose le début de la fenêtre et refuse la page aux cyclistes', async () => {
    const { owner } = await createApprovedConcierge(2);
    const body = await stats(owner.token, 3);
    expect(new Date(body.period_start).getUTCDate()).toBe(1);

    const cyclist = await signup('cyclist');
    const denied = await api().get('/api/owner/stats').set(auth(cyclist.token));
    expect(denied.status).toBe(403);
  });
});
