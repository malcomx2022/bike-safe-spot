import { describe, it, expect, beforeAll } from 'vitest';
import { api, signup, auth, createApprovedConcierge, window, pinCommissionRate } from './helpers.js';

// Lot O : un litige se tranche sur ce qui reste payé. `GET /disputes` sert ce reste
// (`reservations.acquired_amount`) pour que l'écran admin pré-remplisse et plafonne le
// remboursement sans bloquer une réservation déjà remboursée en partie.
async function bookAndPay(conciergeId: string, cyclistToken: string, w: { start_date: string; end_date: string }) {
  const created = await api().post('/api/reservations').set(auth(cyclistToken)).send({ concierge_id: conciergeId, ...w });
  await api().post(`/api/payments/${created.body.id}/confirm`).set(auth(cyclistToken));
  return created.body.id as string;
}

const openDispute = (token: string, rid: string, reason: string) =>
  api().post('/api/disputes').set(auth(token)).send({ reservation_id: rid, reason });

describe('Lot O — litiges sur le reste payé', () => {
  beforeAll(async () => {
    await pinCommissionRate();
  });

  it('sert acquired_amount et rembourse le reste d’une réservation déjà remboursée en partie', async () => {
    const { concierge, admin, owner } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const rid = await bookAndPay(concierge.id, cyclist.token, window(470)); // 4 €

    const first = await openDispute(cyclist.token, rid, 'Prestation en partie défaillante');
    const listed = await api().get('/api/disputes').query({ scope: 'admin', status: 'open' }).set(auth(admin.token));
    const row = listed.body.disputes.find((d: any) => d.id === first.body.id);
    expect(row.reservations.acquired_amount).toBeCloseTo(4, 5);
    // Aucune donnée de la vente au-delà du reste : pas d'objet commission sérialisé.
    expect(row.reservations.commission).toBeUndefined();
    expect(row.reservations.commissions).toBeUndefined();

    const partial = await api().post(`/api/disputes/${first.body.id}/resolve`).set(auth(admin.token)).send({ refund_amount: 1 });
    expect(partial.status).toBe(200);
    expect(partial.body.reservations.payment_status).toBe('partially_refunded');
    expect(partial.body.reservations.acquired_amount).toBeCloseTo(3, 5);

    // Second litige sur la même réservation, une fois le premier tranché.
    const second = await openDispute(cyclist.token, rid, 'Nouveau problème constaté');
    expect(second.status).toBe(201);
    expect(second.body.reservations.acquired_amount).toBeCloseTo(3, 5);

    // Le cycliste et l'hôte lisent le même reste (vue cycliste, vue hôte).
    const mine = await api().get('/api/disputes').set(auth(cyclist.token));
    expect(mine.body.disputes.find((d: any) => d.id === second.body.id).reservations.acquired_amount).toBeCloseTo(3, 5);
    const host = await api().get('/api/disputes').query({ scope: 'owner' }).set(auth(owner.token));
    expect(host.body.disputes.find((d: any) => d.id === second.body.id).reservations.acquired_amount).toBeCloseTo(3, 5);

    // Au-delà du reste : 400 ; le reste exact : remboursé, plus rien d'acquis.
    const over = await api().post(`/api/disputes/${second.body.id}/resolve`).set(auth(admin.token)).send({ refund_amount: 3.5 });
    expect(over.status).toBe(400);
    const rest = await api().post(`/api/disputes/${second.body.id}/resolve`).set(auth(admin.token)).send({ refund_amount: 3 });
    expect(rest.status).toBe(200);
    expect(rest.body.reservations.payment_status).toBe('refunded');
    expect(rest.body.reservations.acquired_amount).toBe(0);

    // Déjà tranché ⇒ 409.
    const again = await api().post(`/api/disputes/${second.body.id}/resolve`).set(auth(admin.token)).send({ refund_amount: 1 });
    expect(again.status).toBe(409);
  });

  it('réserve l’arbitrage aux admins (403) et répond 404 sur un litige inconnu', async () => {
    const { concierge, owner, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const rid = await bookAndPay(concierge.id, cyclist.token, window(471));
    const dispute = await openDispute(cyclist.token, rid, 'Vélo rayé au retour');

    const byOwner = await api().post(`/api/disputes/${dispute.body.id}/resolve`).set(auth(owner.token)).send({ refund_amount: 1 });
    expect(byOwner.status).toBe(403);
    const byCyclist = await api().post(`/api/disputes/${dispute.body.id}/resolve`).set(auth(cyclist.token)).send({ refund_amount: 1 });
    expect(byCyclist.status).toBe(403);

    const unknown = await api()
      .post('/api/disputes/00000000-0000-4000-8000-000000000000/resolve')
      .set(auth(admin.token))
      .send({ refund_amount: 1 });
    expect(unknown.status).toBe(404);
  });
});
