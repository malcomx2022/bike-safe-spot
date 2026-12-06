import { describe, it, expect } from 'vitest';
import { api, signup, auth, createApprovedConcierge, window } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { hostPenaltyAmount } from '../src/penalties.js';
import { getSettings } from '../src/platformSettings.js';

// Lot I : la pénalité de l'hôte qui annule porte sur ce qui reste payé au moment de
// l'annulation (après un remboursement partiel, le reste), jamais sur le montant initial.

type Site = Awaited<ReturnType<typeof createApprovedConcierge>>;

/** Site à 200 €/h (journée à 1 000 €) : 2 h = 400 €, la pénalité n'est bornée ni par le minimum ni par le plafond qu'après un geste. */
async function expensiveSite() {
  const site = await createApprovedConcierge(5);
  await prisma.conciergeService.update({ where: { id: site.concierge.id }, data: { hourlyRate: 200, dailyRate: 1000 } });
  return site;
}

async function paid(site: Site, dayOffset: number) {
  const cyclist = await signup('cyclist');
  const r = await api()
    .post('/api/reservations')
    .set(auth(cyclist.token))
    .send({ concierge_id: site.concierge.id, ...window(dayOffset, 10, 2) });
  expect(r.status).toBe(201);
  const pay = await api().post(`/api/payments/${r.body.id}/confirm`).set(auth(cyclist.token));
  expect(pay.status).toBe(200);
  return { id: r.body.id as string, total: Number(r.body.total_amount), cyclist };
}

/** Geste partiel par litige : `amount` rendu au cycliste, la réservation reste confirmée. */
async function partialRefund(site: Site, r: Awaited<ReturnType<typeof paid>>, amount: number) {
  const dispute = await api()
    .post('/api/disputes')
    .set(auth(r.cyclist.token))
    .send({ reservation_id: r.id, reason: 'Emplacement en partie inaccessible' });
  expect(dispute.status).toBe(201);
  const resolved = await api()
    .post(`/api/disputes/${dispute.body.id}/resolve`)
    .set(auth(site.admin.token))
    .send({ refund_amount: amount, resolution: 'Geste partiel' });
  expect(resolved.status).toBe(200);
}

const ownerCancel = (token: string, id: string) =>
  api().post(`/api/reservations/${id}/owner-cancel`).set(auth(token)).send({ reason: 'Fermeture exceptionnelle' });

describe('Lot I — base de la pénalité de l’hôte', () => {
  it('porte sur ce qui reste payé après un remboursement partiel, pas sur le montant initial', async () => {
    const site = await expensiveSite();
    const r = await paid(site, 600);
    expect(r.total).toBe(400);
    await partialRefund(site, r, 200);

    // Le cycliste voit ce qui reste payé ; l'hôte aussi, pour estimer la pénalité.
    const seen = await api().get(`/api/reservations/${r.id}`).set(auth(site.owner.token));
    expect(seen.body.payment_status).toBe('partially_refunded');
    expect(seen.body.acquired_amount).toBe(200);
    expect(seen.body.total_amount).toBe(400); // montant du reçu, inchangé

    const rule = await getSettings();
    const expected = hostPenaltyAmount(200, rule);
    expect(expected).not.toBe(hostPenaltyAmount(400, rule)); // le test distingue bien les deux bases

    const res = await ownerCancel(site.owner.token, r.id);
    expect(res.status).toBe(200);
    expect(res.body.refund_amount).toBe(200); // tout le reste, commission comprise
    expect(res.body.host_penalty).toBe(expected);
    expect(res.body.acquired_amount).toBe(0);

    const penalty = await prisma.hostPenalty.findUniqueOrThrow({ where: { reservationId: r.id } });
    expect(Number(penalty.amount)).toBe(expected);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'reservation.owner_cancel', targetId: r.id } });
    expect((audit.metadata as { host_penalty: number }).host_penalty).toBe(expected);
  });

  it('reste calculée sur le montant payé quand rien n’a été remboursé', async () => {
    const site = await expensiveSite();
    const r = await paid(site, 601);
    const listed = await api().get('/api/reservations').query({ scope: 'owner', concierge_id: site.concierge.id }).set(auth(site.owner.token));
    expect(listed.body.find((x: { id: string }) => x.id === r.id).acquired_amount).toBe(400);

    const res = await ownerCancel(site.owner.token, r.id);
    expect(res.body.host_penalty).toBe(hostPenaltyAmount(400, await getSettings()));
  });

  it("n'en crée aucune quand un admin annule après un geste partiel", async () => {
    const site = await expensiveSite();
    const r = await paid(site, 602);
    await partialRefund(site, r, 100);
    const res = await ownerCancel(site.admin.token, r.id);
    expect(res.status).toBe(200);
    expect(res.body.refund_amount).toBe(300);
    expect(res.body.host_penalty).toBe(0);
    expect(await prisma.hostPenalty.count({ where: { reservationId: r.id } })).toBe(0);
  });

  it('refuse un tiers (403) et une seconde annulation (409), sans seconde pénalité', async () => {
    const site = await expensiveSite();
    const r = await paid(site, 603);
    await partialRefund(site, r, 150);

    const stranger = await signup('owner');
    expect((await ownerCancel(stranger.token, r.id)).status).toBe(403);
    expect((await ownerCancel(r.cyclist.token, r.id)).status).toBe(403);

    expect((await ownerCancel(site.owner.token, r.id)).status).toBe(200);
    expect((await ownerCancel(site.owner.token, r.id)).status).toBe(409);
    expect(await prisma.hostPenalty.count({ where: { reservationId: r.id } })).toBe(1);
  });
});
