import { describe, it, expect } from 'vitest';
import { api, signup, auth, createApprovedConcierge, window, endServices } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { hostPenaltyAmount } from '../src/penalties.js';
import { DEFAULT_SETTINGS } from '../src/platformSettings.js';

// Pénalité de l'hôte qui annule une réservation payée (DECISIONS_JURIDIQUES §1.3) :
// due à la plateforme, jamais prise sur le remboursement du cycliste, compensée sur un
// versement à venir ou remise par un admin.

type Site = Awaited<ReturnType<typeof createApprovedConcierge>>;

/** Réserve et paie `hours` heures (2 €/h, 15 €/jour). */
async function paid(site: Site, dayOffset: number, hours = 2) {
  const cyclist = await signup('cyclist');
  const r = await api()
    .post('/api/reservations')
    .set(auth(cyclist.token))
    .send({ concierge_id: site.concierge.id, ...window(dayOffset, 10, hours) });
  await api().post(`/api/payments/${r.body.id}/confirm`).set(auth(cyclist.token));
  return { id: r.body.id as string, total: Number(r.body.total_amount), cyclist };
}

const ownerCancel = (token: string, id: string) =>
  api().post(`/api/reservations/${id}/owner-cancel`).set(auth(token)).send({ reason: 'Fermeture exceptionnelle' });

/** Lance les lots et retourne celui de l'hôte, avec la somme des parts hôte qu'il regroupe. */
async function batchFor(site: Site) {
  await endServices(site.owner.userId);
  const run = await api().post('/api/payouts/run').set(auth(site.admin.token)).send({});
  const payout = run.body.payouts.find((p: { owner_id: string }) => p.owner_id === site.owner.userId);
  const gross = await prisma.commission.aggregate({ where: { payoutId: payout.id }, _sum: { ownerPayoutAmount: true } });
  return { payout, gross: Number(gross._sum.ownerPayoutAmount) };
}

describe("barème de la pénalité de l'hôte", () => {
  const rule = { host_cancel_penalty_rate: 0.15, host_cancel_penalty_min: 10, host_cancel_penalty_max: 50 };

  it('applique le taux, borné par le minimum et le plafond', () => {
    expect(hostPenaltyAmount(100, rule)).toBe(15);
    expect(hostPenaltyAmount(4, rule)).toBe(10); // minimum
    expect(hostPenaltyAmount(1000, rule)).toBe(50); // plafond
    expect(hostPenaltyAmount(33.33, rule)).toBe(10);
    expect(hostPenaltyAmount(123.45, rule)).toBe(18.52);
  });

  it('se désactive à zéro et laisse le plafond l\'emporter sur le minimum', () => {
    expect(hostPenaltyAmount(100, { host_cancel_penalty_rate: 0, host_cancel_penalty_min: 0, host_cancel_penalty_max: 50 })).toBe(0);
    expect(hostPenaltyAmount(100, { host_cancel_penalty_rate: 0.15, host_cancel_penalty_min: 10, host_cancel_penalty_max: 5 })).toBe(5);
  });

  it('a pour défauts 15 %, 10 € au moins, 50 € au plus', () => {
    expect(DEFAULT_SETTINGS).toMatchObject(rule);
  });
});

describe("pénalité à l'annulation par l'hôte", () => {
  it('est due par l\'hôte sans rien retirer au remboursement du cycliste', async () => {
    const site = await createApprovedConcierge(5);
    const r = await paid(site, 400);

    const res = await ownerCancel(site.owner.token, r.id);
    expect(res.status).toBe(200);
    expect(res.body.refund_amount).toBe(r.total); // intégral, commission comprise
    expect(res.body.host_penalty).toBe(10);

    const penalty = await prisma.hostPenalty.findUniqueOrThrow({ where: { reservationId: r.id } });
    expect(penalty).toMatchObject({ ownerId: site.owner.userId, status: 'pending', payoutId: null });
    expect(Number(penalty.amount)).toBe(10);

    // Rien au grand-livre tant qu'elle n'est pas compensée : ce n'est pas encore de l'argent reçu.
    expect(await prisma.ledgerEntry.count({ where: { reservationId: r.id, account: 'host_penalty' } })).toBe(0);

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'reservation.owner_cancel', targetId: r.id } });
    expect((audit.metadata as { host_penalty: number }).host_penalty).toBe(10);
  });

  it("n'est pas due quand un admin annule, ni sur une réservation impayée", async () => {
    const site = await createApprovedConcierge(5);
    const byAdmin = await paid(site, 401);
    const res = await ownerCancel(site.admin.token, byAdmin.id);
    expect(res.status).toBe(200);
    expect(res.body.host_penalty).toBe(0);

    const cyclist = await signup('cyclist');
    const unpaid = await api()
      .post('/api/reservations')
      .set(auth(cyclist.token))
      .send({ concierge_id: site.concierge.id, ...window(402) });
    expect((await ownerCancel(site.owner.token, unpaid.body.id)).body.host_penalty).toBe(0);

    expect(await prisma.hostPenalty.count({ where: { ownerId: site.owner.userId } })).toBe(0);
  });
});

describe('compensation sur les versements', () => {
  it('déduit la pénalité du lot suivant et l\'écrit au grand-livre au versement', async () => {
    const site = await createApprovedConcierge(5);
    const cancelled = await paid(site, 410);
    await ownerCancel(site.owner.token, cancelled.id);
    await paid(site, 411, 72); // 3 jours : la part hôte dépasse largement 10 €

    const { payout, gross } = await batchFor(site);
    expect(payout.penalty_amount).toBe(10);
    expect(payout.amount).toBeCloseTo(gross - 10, 2);

    const processed = await api().post(`/api/payouts/${payout.id}/process`).set(auth(site.admin.token));
    expect(processed.body.status).toBe('paid');

    const penalty = await prisma.hostPenalty.findUniqueOrThrow({ where: { reservationId: cancelled.id } });
    expect(penalty.status).toBe('settled');
    expect(penalty.settledAt).toBeTruthy();

    // Le dû de l'hôte quitte `owner_payable` : le net pour lui, la pénalité pour la plateforme.
    const lines = await prisma.ledgerEntry.findMany({ where: { payoutId: payout.id } });
    const sum = (account: string) =>
      lines.filter((l) => l.account === account).reduce((s, l) => s + Number(l.amount), 0);
    expect(sum('owner_payable')).toBeCloseTo(-gross, 2);
    expect(sum('owner_paid')).toBeCloseTo(gross - 10, 2);
    expect(sum('host_penalty')).toBeCloseTo(10, 2);

    // Une pénalité compensée ne se remet plus.
    const waive = await api().post(`/api/penalties/${penalty.id}/waive`).set(auth(site.admin.token)).send({ reason: 'Trop tard' });
    expect(waive.status).toBe(409);
  });

  it('compense en partie un lot trop petit, en laissant 1 € à virer, puis solde au lot suivant', async () => {
    const site = await createApprovedConcierge(5);
    const cancelled = await paid(site, 420);
    await ownerCancel(site.owner.token, cancelled.id);
    await paid(site, 421); // 4 € : la part hôte ne couvre pas 10 €

    const first = await batchFor(site);
    expect(first.gross).toBeGreaterThan(1);
    const part = Math.round((first.gross - 1) * 100) / 100;
    expect(first.payout.penalty_amount).toBeCloseTo(part, 2);
    expect(first.payout.amount).toBeCloseTo(1, 2);
    let penalty = await prisma.hostPenalty.findUniqueOrThrow({ where: { reservationId: cancelled.id } });
    expect(penalty).toMatchObject({ status: 'pending', payoutId: first.payout.id });
    expect(Number(penalty.offsetAmount)).toBeCloseTo(part, 2);

    await api().post(`/api/payouts/${first.payout.id}/process`).set(auth(site.admin.token));
    penalty = await prisma.hostPenalty.findUniqueOrThrow({ where: { reservationId: cancelled.id } });
    // Part versée : historisée ; le reste attend le lot suivant.
    expect(penalty).toMatchObject({ status: 'pending', payoutId: null });
    expect(Number(penalty.offsetAmount)).toBe(0);

    const listed = await api().get('/api/penalties').set(auth(site.owner.token));
    const row = listed.body.penalties.find((p: { id: string }) => p.id === penalty.id);
    expect(row.recovered_amount).toBeCloseTo(part, 2);
    expect(row.remaining_amount).toBeCloseTo(10 - part, 2);
    expect(row.offsets).toEqual([expect.objectContaining({ payout_reference: first.payout.reference })]);

    await paid(site, 422, 72);
    const second = await batchFor(site);
    expect(second.payout.penalty_amount).toBeCloseTo(10 - part, 2);
    await api().post(`/api/payouts/${second.payout.id}/process`).set(auth(site.admin.token));
    penalty = await prisma.hostPenalty.findUniqueOrThrow({ where: { reservationId: cancelled.id }, include: { offsets: true } });
    expect(penalty.status).toBe('settled');
    expect(penalty.offsets.map((o) => Number(o.amount)).reduce((a, b) => a + b, 0)).toBeCloseTo(10, 2);

    // Grand-livre : la pénalité entière, en deux versements, et rien ne manque.
    const booked = await prisma.ledgerEntry.aggregate({
      where: { account: 'host_penalty', payoutId: { in: [first.payout.id, second.payout.id] } },
      _sum: { amount: true },
    });
    expect(Number(booked._sum.amount)).toBeCloseTo(10, 2);
    const ledger = await api().get('/api/admin/ledger').query({ limit: 1 }).set(auth(site.admin.token));
    expect(ledger.body.reconciled).toBe(true);
  });

  it('ne rattache rien quand le lot ne dépasse pas 1 €', async () => {
    const site = await createApprovedConcierge(5);
    const cancelled = await paid(site, 425);
    await ownerCancel(site.owner.token, cancelled.id);
    // Lot artificiellement réduit : une seule commission ramenée à 1 € de part hôte.
    const small = await paid(site, 426);
    await prisma.commission.update({ where: { reservationId: small.id }, data: { ownerPayoutAmount: 1 } });

    const { payout } = await batchFor(site);
    expect(payout.penalty_amount).toBe(0);
    expect(payout.amount).toBeCloseTo(1, 2);
    expect(await prisma.hostPenalty.findUniqueOrThrow({ where: { reservationId: cancelled.id } })).toMatchObject({
      status: 'pending',
      payoutId: null,
    });
  });

  it('libère la pénalité quand le lot est annulé, puis la reprend au lot suivant', async () => {
    const site = await createApprovedConcierge(5);
    const cancelled = await paid(site, 430);
    await ownerCancel(site.owner.token, cancelled.id);
    await paid(site, 431, 72);

    const first = await batchFor(site);
    expect(first.payout.penalty_amount).toBe(10);
    await api().post(`/api/payouts/${first.payout.id}/cancel`).set(auth(site.admin.token));
    expect((await prisma.hostPenalty.findUniqueOrThrow({ where: { reservationId: cancelled.id } })).payoutId).toBeNull();

    const second = await batchFor(site);
    expect(second.payout.id).not.toBe(first.payout.id);
    expect(second.payout.penalty_amount).toBe(10);
  });

  it('recalcule la part de la pénalité si un remboursement réduit le lot qui la couvrait', async () => {
    const site = await createApprovedConcierge(5);
    const cancelled = await paid(site, 440);
    await ownerCancel(site.owner.token, cancelled.id);
    const big = await paid(site, 441, 72);
    const small = await paid(site, 442);

    const { payout } = await batchFor(site);
    expect(payout.penalty_amount).toBe(10);

    // L'admin annule la grosse réservation : il ne reste que 4 € dans le lot.
    expect((await ownerCancel(site.admin.token, big.id)).status).toBe(200);
    const after = await prisma.payout.findUniqueOrThrow({ where: { id: payout.id }, include: { commissions: true } });
    expect(after.commissions.map((c) => c.reservationId)).toEqual([small.id]);
    // Il ne couvre plus 10 € : la pénalité y est rattachée en partie, le lot garde 1 €.
    const left = Number(after.commissions[0].ownerPayoutAmount);
    expect(Number(after.penaltyAmount)).toBeCloseTo(left - 1, 2);
    expect(Number(after.amount)).toBeCloseTo(1, 2);
    const penalty = await prisma.hostPenalty.findUniqueOrThrow({ where: { reservationId: cancelled.id } });
    expect(penalty.payoutId).toBe(payout.id);
    expect(Number(penalty.offsetAmount)).toBeCloseTo(left - 1, 2);
  });
});

describe('remise et consultation', () => {
  it('un admin remet une pénalité due : le lot en attente est recalculé, la remise est tracée', async () => {
    const site = await createApprovedConcierge(5);
    const cancelled = await paid(site, 450);
    await ownerCancel(site.owner.token, cancelled.id);
    await paid(site, 451, 72);
    const { payout, gross } = await batchFor(site);
    const penalty = await prisma.hostPenalty.findUniqueOrThrow({ where: { reservationId: cancelled.id } });

    const refused = await api().post(`/api/penalties/${penalty.id}/waive`).set(auth(site.owner.token)).send({ reason: 'Force majeure' });
    expect(refused.status).toBe(403);
    const noReason = await api().post(`/api/penalties/${penalty.id}/waive`).set(auth(site.admin.token)).send({ reason: '' });
    expect(noReason.status).toBe(400);

    const waived = await api().post(`/api/penalties/${penalty.id}/waive`).set(auth(site.admin.token)).send({ reason: 'Inondation du local' });
    expect(waived.status).toBe(200);
    expect(waived.body).toMatchObject({ status: 'waived', waive_reason: 'Inondation du local', payout_id: null });

    const after = await prisma.payout.findUniqueOrThrow({ where: { id: payout.id } });
    expect(Number(after.penaltyAmount)).toBe(0);
    expect(Number(after.amount)).toBeCloseTo(gross, 2);

    expect(await prisma.auditLog.count({ where: { action: 'penalty.waive', targetId: penalty.id } })).toBe(1);
    const again = await api().post(`/api/penalties/${penalty.id}/waive`).set(auth(site.admin.token)).send({ reason: 'Encore' });
    expect(again.status).toBe(409);
  });

  it('remet seulement le reste d’une pénalité déjà recouvrée en partie', async () => {
    const site = await createApprovedConcierge(5);
    const cancelled = await paid(site, 455);
    await ownerCancel(site.owner.token, cancelled.id);
    await paid(site, 456);
    const { payout, gross } = await batchFor(site);
    await api().post(`/api/payouts/${payout.id}/process`).set(auth(site.admin.token));
    const part = Math.round((gross - 1) * 100) / 100;
    const penalty = await prisma.hostPenalty.findUniqueOrThrow({ where: { reservationId: cancelled.id } });

    const waived = await api().post(`/api/penalties/${penalty.id}/waive`).set(auth(site.admin.token)).send({ reason: 'Départ de la plateforme' });
    expect(waived.status).toBe(200);
    expect(waived.body).toMatchObject({ status: 'waived', remaining_amount: 0 });
    expect(waived.body.recovered_amount).toBeCloseTo(part, 2);
    // La part déjà compensée reste au grand-livre.
    const booked = await prisma.ledgerEntry.aggregate({ where: { account: 'host_penalty', payoutId: payout.id }, _sum: { amount: true } });
    expect(Number(booked._sum.amount)).toBeCloseTo(part, 2);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'penalty.waive', targetId: penalty.id } });
    expect((audit.metadata as { waived_amount: number }).waived_amount).toBeCloseTo(10 - part, 2);
  });

  it("un hôte ne voit que ses pénalités ; l'admin les voit toutes ; un cycliste aucune", async () => {
    const a = await createApprovedConcierge(5);
    const b = await createApprovedConcierge(5);
    const ra = await paid(a, 460);
    const rb = await paid(b, 461);
    await ownerCancel(a.owner.token, ra.id);
    await ownerCancel(b.owner.token, rb.id);

    const mine = await api().get('/api/penalties').set(auth(a.owner.token));
    expect(mine.body.penalties.map((p: { reservation_id: string }) => p.reservation_id)).toEqual([ra.id]);
    expect(mine.body.due_total).toBe(10);
    expect(mine.body.total).toBe(1);
    expect(mine.body.penalties[0]).toMatchObject({ amount: 10, status: 'pending', concierge_name: a.concierge.name });

    const forged = await api().get('/api/penalties').query({ scope: 'admin' }).set(auth(a.owner.token));
    expect(forged.status).toBe(403);

    const all = await api().get('/api/penalties').query({ scope: 'admin', status: 'pending' }).set(auth(a.admin.token));
    const ids = all.body.penalties.map((p: { reservation_id: string }) => p.reservation_id);
    expect(ids).toEqual(expect.arrayContaining([ra.id, rb.id]));

    const cyclist = await signup('cyclist');
    expect((await api().get('/api/penalties').set(auth(cyclist.token))).status).toBe(403);
  });

  it("figure dans l'export RGPD de l'hôte, sans l'identité de l'admin", async () => {
    const site = await createApprovedConcierge(5);
    const r = await paid(site, 470);
    await ownerCancel(site.owner.token, r.id);
    const exported = await api().get('/api/profiles/me/export').set(auth(site.owner.token));
    expect(exported.body.host_penalties).toHaveLength(1);
    expect(exported.body.host_penalties[0]).not.toHaveProperty('waivedById');
  });
});
