import { describe, it, expect, beforeAll } from 'vitest';
import { noShowWithPhoto, api, signup, auth, ADMIN_CODE, pinCommissionRate, endServices } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { sentEmails } from '../src/email.js';
import { noShowFee, noShowGraceHours } from '../src/routes/reservations.js';
import { ensurePassPlans } from '../src/passPlans.js';

// Décisions juridiques §1 à §3 : annulation par l'hôte (remboursement intégral),
// non-présentation (frais plafonnés). Le dépassement a son fichier : overstay.test.ts.
// Taux épinglé à 15 % : tarifs 2 €/h et 15 €/jour.

const HOUR = 3_600_000;

async function site() {
  const admin = await signup('admin', { adminCode: ADMIN_CODE });
  const owner = await signup('owner');
  const c = await api()
    .post('/api/concierges')
    .set(auth(owner.token))
    .send({
      name: `Host-${Date.now()}`, address: '1 rue H', city: 'Lyon', postal_code: '69001',
      hourly_rate: 2, daily_rate: 15, capacity: 5,
    });
  await api().post(`/api/concierges/${c.body.id}/approve`).set(auth(admin.token));
  return { admin, owner, conciergeId: c.body.id as string };
}

/** Réserve `hours` heures à partir de demain, paie si demandé. */
async function booking(hours = 2, { pay = true }: { pay?: boolean } = {}) {
  const s = await site();
  const cyclist = await signup('cyclist');
  const startMs = Date.now() + 26 * HOUR;
  const r = await api()
    .post('/api/reservations')
    .set(auth(cyclist.token))
    .send({
      concierge_id: s.conciergeId,
      start_date: new Date(startMs).toISOString(),
      end_date: new Date(startMs + hours * HOUR).toISOString(),
    });
  if (pay) await api().post(`/api/payments/${r.body.id}/confirm`).set(auth(cyclist.token));
  return { ...s, cyclist, id: r.body.id as string, total: Number(r.body.total_amount) };
}

/** Recule la réservation pour que son début remonte à `hoursAgo` heures. */
async function startedAgo(id: string, hoursAgo: number) {
  const r = await prisma.reservation.findUniqueOrThrow({ where: { id } });
  const shift = r.startDate.getTime() - (Date.now() - hoursAgo * HOUR);
  await prisma.reservation.update({
    where: { id },
    data: { startDate: new Date(r.startDate.getTime() - shift), endDate: new Date(r.endDate.getTime() - shift) },
  });
}

async function ledgerOf(adminToken: string, reservationId: string) {
  const body = (await api().get('/api/admin/ledger').query({ limit: 500 }).set(auth(adminToken))).body;
  const sum = (account: string) =>
    body.entries
      .filter((e: { reservation_id: string; account: string }) => e.reservation_id === reservationId && e.account === account)
      .reduce((s: number, e: { amount: number }) => s + Number(e.amount), 0);
  return { reconciled: body.reconciled as boolean, sum };
}

const commissionOf = (reservationId: string) => prisma.commission.findUniqueOrThrow({ where: { reservationId } });
const ownerCancel = (token: string, id: string, reason = 'Local fermé pour travaux') =>
  api().post(`/api/reservations/${id}/owner-cancel`).set(auth(token)).send({ reason });
const noShow = (token: string, id: string, note = 'Deux appels sans réponse, place vide') =>
  api().post(`/api/reservations/${id}/no-show`).set(auth(token)).send({ note });
/** § 2.3 : deux tentatives de contact tracées avant le constat (test/no-show.test.ts). */
async function contacted(token: string, id: string) {
  for (const channel of ['sms', 'phone']) {
    const r = await api().post(`/api/reservations/${id}/contact-attempts`).set(auth(token)).send({ channel });
    expect(r.status).toBe(201);
  }
}

beforeAll(async () => {
  await pinCommissionRate(0.15, 0);
});

describe('annulation par l’hôte', () => {
  it('rembourse tout, commission comprise, et garde un grand-livre équilibré', async () => {
    const b = await booking(2); // 4 € : plateforme 0,60, hôte 3,40
    const mailsBefore = sentEmails.length;

    const res = await ownerCancel(b.owner.token, b.id);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: 'cancelled',
      payment_status: 'refunded',
      cancelled_by: 'owner',
      cancellation_reason: 'Local fermé pour travaux',
      refund_amount: 4,
      cancellation_fee: 0,
    });

    expect((await commissionOf(b.id)).status).toBe('refunded');
    const ledger = await ledgerOf(b.admin.token, b.id);
    expect(ledger.reconciled).toBe(true);
    expect(ledger.sum('refund')).toBeCloseTo(4, 5);
    // Rien ne reste acquis : ni commission, ni frais d'annulation, ni part hôte.
    expect(ledger.sum('platform_commission')).toBeCloseTo(0, 5);
    expect(ledger.sum('cancellation_fee')).toBeCloseTo(0, 5);
    expect(ledger.sum('owner_payable')).toBeCloseTo(0, 5);

    const audit = await prisma.auditLog.findFirst({ where: { action: 'reservation.owner_cancel', targetId: b.id } });
    expect(audit?.actorId).toBe(b.owner.userId);
    expect(audit?.metadata).toMatchObject({ refund_amount: 4, reason: 'Local fermé pour travaux' });

    const mail = sentEmails.slice(mailsBefore).find((m) => m.to === b.cyclist.email);
    expect(mail?.subject).toContain('annulée par l');
    expect(mail?.html).toContain('14 jours');
    expect(mail?.html).toMatch(/4,00/);
  });

  it('reprend la part déjà versée à l’hôte', async () => {
    const b = await booking(2);
    await endServices(b.owner.userId);
    const run = await api().post('/api/payouts/run').set(auth(b.admin.token)).send({});
    const payout = run.body.payouts.find((p: { owner_id: string }) => p.owner_id === b.owner.userId);
    await api().post(`/api/payouts/${payout.id}/process`).set(auth(b.admin.token));
    expect((await commissionOf(b.id)).status).toBe('paid');

    const res = await ownerCancel(b.owner.token, b.id);
    expect(res.status).toBe(200);
    expect(res.body.payment_status).toBe('refunded');
    const ledger = await ledgerOf(b.admin.token, b.id);
    expect(ledger.reconciled).toBe(true);
    // Versée (+3,40) puis reprise (−3,40) sur le compte « déjà payé à l'hôte ».
    const reversal = await prisma.ledgerEntry.findFirst({
      where: { reservationId: b.id, account: 'owner_paid', entryType: 'cancellation' },
    });
    expect(Number(reversal?.amount)).toBeCloseTo(-3.4, 5);
  });

  it('rembourse le reste après un remboursement partiel', async () => {
    const b = await booking(12); // 24 €
    const dispute = await api().post('/api/disputes').set(auth(b.cyclist.token)).send({ reservation_id: b.id, reason: 'Accès difficile le premier soir' });
    expect(dispute.status).toBe(201);
    const resolved = await api()
      .post(`/api/disputes/${dispute.body.id}/resolve`)
      .set(auth(b.admin.token))
      .send({ refund_amount: 4, resolution: 'Geste commercial partiel' });
    expect(resolved.status).toBe(200);

    const res = await ownerCancel(b.owner.token, b.id);
    expect(res.status).toBe(200);
    expect(res.body.refund_amount).toBe(20);
    expect(res.body.payment_status).toBe('refunded');
    expect((await ledgerOf(b.admin.token, b.id)).reconciled).toBe(true);
  });

  it('annule sans remboursement une réservation pas encore payée', async () => {
    const b = await booking(2, { pay: false });
    const res = await ownerCancel(b.owner.token, b.id);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'cancelled', payment_status: 'pending', cancelled_by: 'owner', refund_amount: 0 });
    // Annulée : elle ne peut plus être payée.
    const pay = await api().post(`/api/payments/${b.id}/confirm`).set(auth(b.cyclist.token));
    expect(pay.status).toBe(409);
  });

  it('un admin peut annuler ; un autre hôte ou le cycliste, non', async () => {
    const b = await booking(2);
    const stranger = await signup('owner');
    expect((await ownerCancel(stranger.token, b.id)).status).toBe(403);
    expect((await ownerCancel(b.cyclist.token, b.id)).status).toBe(403);
    expect((await api().post(`/api/reservations/${b.id}/owner-cancel`).send({ reason: 'abc' })).status).toBe(401);
    expect((await ownerCancel(b.admin.token, b.id)).status).toBe(200);
  });

  it('exige un motif et refuse une réservation déjà annulée ou commencée', async () => {
    const b = await booking(2);
    expect((await ownerCancel(b.owner.token, b.id, 'x')).status).toBe(400);
    expect((await ownerCancel(b.owner.token, b.id)).status).toBe(200);
    expect((await ownerCancel(b.owner.token, b.id)).status).toBe(409);

    const started = await booking(2);
    const code = await api().get(`/api/validation/reservation/${started.id}`).set(auth(started.cyclist.token));
    await api().post('/api/validation/check-in/pin').set(auth(started.owner.token)).send({ pin_code: code.body.pin_code });
    expect((await ownerCancel(started.owner.token, started.id)).status).toBe(409);
  });
});

describe('non-présentation', () => {
  it('calcule des frais plafonnés', () => {
    const short = { startDate: new Date(0), endDate: new Date(12 * HOUR) };
    const long = { startDate: new Date(0), endDate: new Date(72 * HOUR) };
    const rates = { hourly: 2, daily: 15 };
    expect(noShowGraceHours(short)).toBe(2);
    expect(noShowGraceHours(long)).toBe(24);
    const photo = { photo: true };
    // Avec photo et attestation — ≤ 24 h : première heure, 50 % ou 5 € — le plus élevé,
    // sans dépasser le montant payé.
    expect(noShowFee(short, 24, rates, photo)).toBe(12);
    expect(noShowFee(short, 4, rates, photo)).toBe(4);
    expect(noShowFee(short, 8, { hourly: 6, daily: 15 }, photo)).toBe(6);
    // > 24 h : premier jour ou 25 %, dans la limite de 7 jours.
    expect(noShowFee(long, 45, rates, photo)).toBe(15);
    expect(noShowFee(long, 200, rates, photo)).toBe(50);
    expect(noShowFee(long, 600, rates, photo)).toBe(105);
    // Décision 2 — sans photo : plafonnés à la première heure ou au premier jour.
    const none = { photo: false };
    expect(noShowFee(short, 24, rates, none)).toBe(2);
    expect(noShowFee(short, 1.5, rates, none)).toBe(1.5);
    expect(noShowFee(long, 45, rates, none)).toBe(15);
    expect(noShowFee(long, 600, rates, none)).toBe(15);
  });

  it('refuse avant la fin du délai de grâce', async () => {
    const b = await booking(12);
    expect((await noShow(b.owner.token, b.id)).status).toBe(409); // pas encore commencée
    await startedAgo(b.id, 1);
    expect((await noShow(b.owner.token, b.id)).status).toBe(409); // 1 h < 2 h de grâce
    const still = await prisma.reservation.findUniqueOrThrow({ where: { id: b.id } });
    expect(still.status).toBe('confirmed');
  });

  it('retient les frais, rembourse le solde, et ne laisse de commission que sur les frais', async () => {
    const b = await booking(12); // 24 € : frais 12 €, remboursé 12 €
    await startedAgo(b.id, 3);
    await contacted(b.owner.token, b.id);
    const mailsBefore = sentEmails.length;

    // Photo jointe et attestée : barème complet (Décision 2).
    const res = await noShowWithPhoto(b.owner.token, b.id, 'Deux appels sans réponse, place vide');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: 'cancelled',
      payment_status: 'partially_refunded',
      cancelled_by: 'owner',
      cancellation_reason: 'no_show',
      refund_amount: 12,
      cancellation_fee: 12,
      total_amount: 24,
    });
    expect(res.body.no_show_at).toBeTruthy();

    // 15 % des 12 € retenus, pas des 24 € payés.
    const c = await commissionOf(b.id);
    expect(Number(c.platformAmount)).toBeCloseTo(1.8, 5);
    expect(Number(c.ownerPayoutAmount)).toBeCloseTo(10.2, 5);
    const ledger = await ledgerOf(b.admin.token, b.id);
    expect(ledger.reconciled).toBe(true);
    expect(ledger.sum('refund')).toBeCloseTo(12, 5);
    expect(ledger.sum('platform_commission')).toBeCloseTo(0, 5);
    expect(ledger.sum('cancellation_fee')).toBeCloseTo(1.8, 5);

    const audit = await prisma.auditLog.findFirst({ where: { action: 'reservation.no_show', targetId: b.id } });
    expect(audit?.metadata).toMatchObject({
      fee: 12,
      refund_amount: 12,
      note: 'Deux appels sans réponse, place vide',
      with_photo: true,
    });
    const mail = sentEmails.slice(mailsBefore).find((m) => m.to === b.cyclist.email);
    expect(mail?.subject).toContain('Non-présentation');
  });

  it('lot Q : après un remboursement partiel, les frais portent sur ce qui reste payé', async () => {
    const b = await booking(12); // 24 € payés
    const dispute = await api().post('/api/disputes').set(auth(b.cyclist.token)).send({ reservation_id: b.id, reason: 'Accès difficile' });
    expect(dispute.status).toBe(201);
    const resolved = await api()
      .post(`/api/disputes/${dispute.body.id}/resolve`)
      .set(auth(b.admin.token))
      .send({ refund_amount: 12, resolution: 'Geste commercial partiel' });
    expect(resolved.status).toBe(200);
    await startedAgo(b.id, 3);
    await contacted(b.owner.token, b.id);

    // Reste payé 12 € : frais = max(2 € de l'heure, 50 % × 12, 5 €) = 6 €, 6 € rendus.
    // Avant : 50 % des 24 € initiaux, soit les 12 € restants retenus, rien rendu.
    const res = await noShowWithPhoto(b.owner.token, b.id, 'Deux appels sans réponse, place vide');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ refund_amount: 6, cancellation_fee: 6, payment_status: 'partially_refunded' });
    expect((await ledgerOf(b.admin.token, b.id)).reconciled).toBe(true);
  });

  it('applique 24 h de grâce et le plafond d’un jour à une réservation longue', async () => {
    const b = await booking(72); // 3 jours = 45 € : frais 15 €
    await startedAgo(b.id, 5);
    expect((await noShow(b.owner.token, b.id)).status).toBe(409);
    await startedAgo(b.id, 25);
    await contacted(b.owner.token, b.id);
    const res = await noShow(b.owner.token, b.id);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ refund_amount: 30, cancellation_fee: 15, payment_status: 'partially_refunded' });
  });

  it('refuse une période de pass, une réservation impayée ou déjà commencée, et un tiers', async () => {
    const b = await booking(12);
    await startedAgo(b.id, 3);
    const stranger = await signup('owner');
    expect((await noShow(stranger.token, b.id)).status).toBe(403);
    expect((await noShow(b.owner.token, b.id, '')).status).toBe(400);

    // La CI ne joue pas le seed : les formules de référence sont créées ici (rejouable).
    await ensurePassPlans();
    const plan = await prisma.passPlan.findFirstOrThrow();
    const pass = await prisma.pass.create({
      data: { userId: b.cyclist.userId, planId: plan.id, conciergeId: b.conciergeId, status: 'active', autoRenew: true },
    });
    await prisma.reservation.update({ where: { id: b.id }, data: { passId: pass.id } });
    expect((await noShow(b.owner.token, b.id)).status).toBe(409);
    // L'écran de l'hôte s'appuie sur `pass_id` pour ne pas proposer ce bouton.
    const listed = await api()
      .get('/api/reservations')
      .query({ scope: 'owner', concierge_id: b.conciergeId })
      .set('Authorization', `Bearer ${b.owner.token}`);
    expect(listed.body.find((r: { id: string }) => r.id === b.id).pass_id).toBe(pass.id);
    await prisma.reservation.update({ where: { id: b.id }, data: { passId: null } });
    await prisma.pass.delete({ where: { id: pass.id } });

    const unpaid = await booking(12, { pay: false });
    await startedAgo(unpaid.id, 3);
    expect((await noShow(unpaid.owner.token, unpaid.id)).status).toBe(409);

    await contacted(b.owner.token, b.id);
    expect((await noShow(b.owner.token, b.id)).status).toBe(200);
    expect((await noShow(b.owner.token, b.id)).status).toBe(409); // déjà clôturée
  });
});

// Le dépassement au check-out (grâce, plafond, paiement séparé) : test/overstay.test.ts.
