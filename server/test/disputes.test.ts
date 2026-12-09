import { describe, it, expect, beforeAll } from 'vitest';
import { api, signup, auth, createApprovedConcierge, window, pinCommissionRate, endServices } from './helpers.js';

async function bookAndPay(conciergeId: string, cyclistToken: string, w: { start_date: string; end_date: string }) {
  const created = await api().post('/api/reservations').set(auth(cyclistToken)).send({ concierge_id: conciergeId, ...w });
  await api().post(`/api/payments/${created.body.id}/confirm`).set(auth(cyclistToken));
  return created.body.id;
}

async function ownerCommission(ownerToken: string, reservationId: string) {
  const res = await api().get('/api/commissions/mine').query({ limit: 100 }).set(auth(ownerToken));
  return res.body.commissions.find((c: any) => c.reservation_id === reservationId);
}

describe('disputes (litiges)', () => {
  // Amounts below assume 15% / no fixed fee; another file may have changed it.
  beforeAll(async () => {
    await pinCommissionRate();
  });

  it('serves an owner the disputes filed against their own concierges, and only those', async () => {
    const { concierge, owner } = await createApprovedConcierge(5);
    const otherOwnerSetup = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const rid = await bookAndPay(concierge.id, cyclist.token, window(430));
    await api()
      .post('/api/disputes')
      .set(auth(cyclist.token))
      .send({ reservation_id: rid, reason: 'Vélo rendu sale' });

    const mine = await api().get('/api/disputes').query({ scope: 'owner' }).set(auth(owner.token));
    expect(mine.status).toBe(200);
    expect(mine.body.disputes).toHaveLength(1);
    expect(mine.body.disputes[0].reservation_id).toBe(rid);
    // Le plaignant reste anonyme pour le propriétaire.
    expect(mine.body.disputes[0].cyclist_profile).toBeUndefined();

    // Un autre propriétaire ne voit rien de ce litige.
    const others = await api()
      .get('/api/disputes')
      .query({ scope: 'owner' })
      .set(auth(otherOwnerSetup.owner.token));
    expect(others.body.disputes.find((d: any) => d.reservation_id === rid)).toBeUndefined();
  });

  it('denies the owner scope to a cyclist', async () => {
    const cyclist = await signup('cyclist');
    const res = await api().get('/api/disputes').query({ scope: 'owner' }).set(auth(cyclist.token));
    expect(res.status).toBe(403);
  });

  it('lets a cyclist open a dispute on their paid reservation', async () => {
    const { concierge } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const rid = await bookAndPay(concierge.id, cyclist.token, window(400));

    const res = await api()
      .post('/api/disputes')
      .set(auth(cyclist.token))
      .send({ reservation_id: rid, reason: 'Vélo endommagé au retour' });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('open');
    expect(res.body.reservation_id).toBe(rid);
  });

  it('rejects a dispute on an unpaid reservation, on another user’s reservation, and duplicates', async () => {
    const { concierge } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const other = await signup('cyclist');

    // Unpaid reservation.
    const unpaid = await api()
      .post('/api/reservations')
      .set(auth(cyclist.token))
      .send({ concierge_id: concierge.id, ...window(401) });
    const onUnpaid = await api()
      .post('/api/disputes')
      .set(auth(cyclist.token))
      .send({ reservation_id: unpaid.body.id, reason: 'Test raison litige' });
    expect(onUnpaid.status).toBe(400);

    // Paid reservation, contested by another user.
    const rid = await bookAndPay(concierge.id, cyclist.token, window(402));
    const byOther = await api()
      .post('/api/disputes')
      .set(auth(other.token))
      .send({ reservation_id: rid, reason: 'Pas mon problème mais bon' });
    expect(byOther.status).toBe(403);

    // Duplicate open dispute.
    await api().post('/api/disputes').set(auth(cyclist.token)).send({ reservation_id: rid, reason: 'Premier litige ouvert' });
    const dup = await api().post('/api/disputes').set(auth(cyclist.token)).send({ reservation_id: rid, reason: 'Second litige refusé' });
    expect(dup.status).toBe(409);
  });

  it('resolves with a FULL refund: reservation cancelled, commission reversed, slot freed', async () => {
    const { concierge, owner, admin } = await createApprovedConcierge(2);
    const cyclist = await signup('cyclist');
    const w = window(403);
    const rid = await bookAndPay(concierge.id, cyclist.token, w); // total 4€
    const dispute = await api()
      .post('/api/disputes')
      .set(auth(cyclist.token))
      .send({ reservation_id: rid, reason: 'Service non rendu du tout' });

    const resolved = await api()
      .post(`/api/disputes/${dispute.body.id}/resolve`)
      .set(auth(admin.token))
      .send({ refund_amount: 4, resolution: 'Remboursement intégral' });
    expect(resolved.status).toBe(200);
    expect(resolved.body.status).toBe('resolved');
    expect(resolved.body.refund_amount).toBeCloseTo(4, 5);

    const commission = await ownerCommission(owner.token, rid);
    expect(commission.status).toBe('refunded');

    // Slot freed.
    const avail = await api().get(`/api/concierges/${concierge.id}/availability`).query({ start: w.start_date, end: w.end_date });
    expect(avail.body.available).toBe(2);
  });

  it('resolves with a PARTIAL refund: owner payout reduced, reservation partially_refunded', async () => {
    const { concierge, owner, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const rid = await bookAndPay(concierge.id, cyclist.token, window(404)); // total 4€, payout 3.4€

    const before = await ownerCommission(owner.token, rid);
    expect(before.owner_payout_amount).toBeCloseTo(3.4, 5);

    const dispute = await api()
      .post('/api/disputes')
      .set(auth(cyclist.token))
      .send({ reservation_id: rid, reason: 'Prestation partiellement défaillante' });
    const resolved = await api()
      .post(`/api/disputes/${dispute.body.id}/resolve`)
      .set(auth(admin.token))
      .send({ refund_amount: 1 });
    expect(resolved.status).toBe(200);
    expect(resolved.body.refund_amount).toBeCloseTo(1, 5);

    const after = await ownerCommission(owner.token, rid);
    expect(after.owner_payout_amount).toBeCloseTo(2.4, 5); // 3.4 - 1
    expect(after.platform_amount).toBeCloseTo(0.6, 5); // unchanged (refund < payout)
    expect(after.status).toBe('pending');
  });

  it('rejects a dispute without any financial change', async () => {
    const { concierge, owner, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const rid = await bookAndPay(concierge.id, cyclist.token, window(405));
    const dispute = await api()
      .post('/api/disputes')
      .set(auth(cyclist.token))
      .send({ reservation_id: rid, reason: 'Réclamation infondée à rejeter' });

    const rejected = await api()
      .post(`/api/disputes/${dispute.body.id}/reject`)
      .set(auth(admin.token))
      .send({ resolution: 'Preuves insuffisantes' });
    expect(rejected.status).toBe(200);
    expect(rejected.body.status).toBe('rejected');

    const commission = await ownerCommission(owner.token, rid);
    expect(commission.status).toBe('pending');
    expect(commission.owner_payout_amount).toBeCloseTo(3.4, 5);
  });

  it('blocks a refund over the paid amount, and claws back an owner share already paid out (P1-14)', async () => {
    const { concierge, admin, owner } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const rid = await bookAndPay(concierge.id, cyclist.token, window(406));
    const dispute = await api()
      .post('/api/disputes')
      .set(auth(cyclist.token))
      .send({ reservation_id: rid, reason: 'Litige sur montant excessif' });

    const tooMuch = await api()
      .post(`/api/disputes/${dispute.body.id}/resolve`)
      .set(auth(admin.token))
      .send({ refund_amount: 999 });
    expect(tooMuch.status).toBe(400);

    // Commission versée : l'arbitrage n'est plus bloqué, la part hôte est reprise (P1-14).
    // En mode mock il n'y a pas de transfert Stripe : la reprise ne vit qu'au grand-livre,
    // depuis `owner_paid` (le chemin Stripe est couvert par clawback.test.ts).
    await endServices(owner.userId);
    await api().post('/api/payouts/run').set(auth(admin.token)).send({ auto_process: true });
    const afterPayout = await api()
      .post(`/api/disputes/${dispute.body.id}/resolve`)
      .set(auth(admin.token))
      .send({ refund_amount: 1 });
    expect(afterPayout.status).toBe(200);

    const ledger = (await api().get('/api/admin/ledger').query({ limit: 500 }).set(auth(admin.token))).body;
    const sum = (account: string) =>
      ledger.entries
        .filter((e: any) => e.reservation_id === rid && e.account === account)
        .reduce((s: number, e: any) => s + Number(e.amount), 0);
    expect(ledger.reconciled).toBe(true);
    expect(sum('refund')).toBeCloseTo(1, 5);
    expect(sum('owner_paid')).toBeCloseTo(-1, 5);
  });

  it('scopes listing (cyclist sees own, admin sees all) and forbids non-admin arbitration', async () => {
    const { concierge, admin } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const rid = await bookAndPay(concierge.id, cyclist.token, window(407));
    const dispute = await api()
      .post('/api/disputes')
      .set(auth(cyclist.token))
      .send({ reservation_id: rid, reason: 'Litige de test pour scope' });

    // Cyclist sees own.
    const mine = await api().get('/api/disputes').query({ scope: 'mine' }).set(auth(cyclist.token));
    expect(mine.body.disputes.some((d: any) => d.id === dispute.body.id)).toBe(true);

    // Another cyclist does not.
    const other = await signup('cyclist');
    const others = await api().get('/api/disputes').query({ scope: 'mine' }).set(auth(other.token));
    expect(others.body.disputes.some((d: any) => d.id === dispute.body.id)).toBe(false);

    // Admin sees it.
    const all = await api().get('/api/disputes').query({ scope: 'admin' }).set(auth(admin.token));
    expect(all.body.disputes.some((d: any) => d.id === dispute.body.id)).toBe(true);

    // Non-admin cannot resolve or reject.
    expect((await api().post(`/api/disputes/${dispute.body.id}/resolve`).set(auth(cyclist.token)).send({ refund_amount: 1 })).status).toBe(403);
    expect((await api().post(`/api/disputes/${dispute.body.id}/reject`).set(auth(cyclist.token)).send({})).status).toBe(403);
  });
});
