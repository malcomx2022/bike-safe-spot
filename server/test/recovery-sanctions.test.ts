import { describe, it, expect, beforeAll } from 'vitest';
import { api, signup, auth, ADMIN_CODE, TEST_PASSWORD, createApprovedConcierge, window, pinCommissionRate } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { sentEmails } from '../src/email.js';
import { sendOverstayReminders, writeOffPrescribedOverstays } from '../src/overstay.js';
import { runPenaltyRecovery } from '../src/penaltyRecovery.js';

// Recouvrement et sanctions (DECISIONS_JURIDIQUES § 7) : mise en demeure et restriction d'un
// dépassement impayé, prescription ; facture, mise en demeure et paiement d'une pénalité
// non couverte ; procédure de suspension pour annulations répétées. Rien ne s'applique à
// qui n'a pas accepté les CGU qui le prévoient.

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const OLD_TERMS = '2026-12-03.3';

type Site = Awaited<ReturnType<typeof createApprovedConcierge>>;

/** Cycliste avec un dépassement de 6 € dû sur un site neuf. */
async function overstayDue() {
  const site = await createApprovedConcierge(5);
  const cyclist = await signup('cyclist');
  const r = await api()
    .post('/api/reservations')
    .set(auth(cyclist.token))
    .send({ concierge_id: site.concierge.id, ...window(300, 10, 2) });
  const id = r.body.id as string;
  await api().post(`/api/payments/${id}/confirm`).set(auth(cyclist.token));
  const code = await api().get(`/api/validation/reservation/${id}`).set(auth(cyclist.token));
  await api().post('/api/validation/check-in/pin').set(auth(site.owner.token)).send({ pin_code: code.body.pin_code });
  const end = Date.now() - 2.5 * HOUR;
  await prisma.reservation.update({ where: { id }, data: { startDate: new Date(end - 2 * HOUR), endDate: new Date(end) } });
  await api().post('/api/validation/check-out').set(auth(site.owner.token)).send({ reservation_id: id });
  return { site, cyclist, id };
}

const book = (site: Site, token: string, dayOffset: number) =>
  api().post('/api/reservations').set(auth(token)).send({ concierge_id: site.concierge.id, ...window(dayOffset, 10, 2) });

/** Réservation payée puis annulée par l'hôte : une pénalité naît. */
async function hostCancels(site: Site, dayOffset: number) {
  const cyclist = await signup('cyclist');
  const r = await book(site, cyclist.token, dayOffset);
  await api().post(`/api/payments/${r.body.id}/confirm`).set(auth(cyclist.token));
  const res = await api()
    .post(`/api/reservations/${r.body.id}/owner-cancel`)
    .set(auth(site.owner.token))
    .send({ reason: 'Fermeture exceptionnelle' });
  expect(res.status).toBe(200);
  return prisma.hostPenalty.findUniqueOrThrow({ where: { reservationId: r.body.id } });
}

const newSite = (token: string) =>
  api().post('/api/concierges').set(auth(token)).send({
    name: `New-${Date.now()}`, address: '1 rue N', city: 'Lyon', postal_code: '69001',
    hourly_rate: 2, daily_rate: 15, capacity: 3,
  });

beforeAll(async () => {
  await pinCommissionRate(0.15, 0);
});

describe('dépassement impayé (§ 7.1)', () => {
  it('la relance de J+10 vaut mise en demeure et annonce la restriction', async () => {
    const b = await overstayDue();
    await prisma.reservation.update({ where: { id: b.id }, data: { overstayDueAt: new Date(Date.now() - 11 * DAY), overstayReminders: 1 } });
    const before = sentEmails.length;
    await sendOverstayReminders();
    const r = await prisma.reservation.findUniqueOrThrow({ where: { id: b.id } });
    expect(r.overstayReminders).toBe(2);
    expect(r.overstayFormalNoticeAt).toBeInstanceOf(Date);
    const mail = sentEmails.slice(before).find((m) => m.subject.startsWith('Mise en demeure') && m.subject.includes(b.site.concierge.name));
    expect(mail?.html).toContain('sous 8 jours');
    expect(mail?.html).toContain('aucune nouvelle réservation');
  });

  it("n'annonce aucune restriction à qui n'a pas accepté les nouvelles CGU", async () => {
    const b = await overstayDue();
    await prisma.user.update({ where: { id: b.cyclist.userId }, data: { termsVersion: OLD_TERMS } });
    await prisma.reservation.update({ where: { id: b.id }, data: { overstayDueAt: new Date(Date.now() - 11 * DAY), overstayReminders: 1 } });
    const before = sentEmails.length;
    await sendOverstayReminders();
    const r = await prisma.reservation.findUniqueOrThrow({ where: { id: b.id } });
    expect(r.overstayFormalNoticeAt).toBeNull();
    const mail = sentEmails.slice(before).find((m) => m.subject.includes(b.site.concierge.name));
    expect(mail?.html).not.toContain('aucune nouvelle réservation');
  });

  it('bloque les nouvelles réservations 8 jours après la mise en demeure, jusqu’au paiement', async () => {
    const b = await overstayDue();
    await prisma.reservation.update({ where: { id: b.id }, data: { overstayReminders: 2, overstayFormalNoticeAt: new Date(Date.now() - 7 * DAY) } });
    expect((await book(b.site, b.cyclist.token, 310)).status).toBe(201);

    await prisma.reservation.update({ where: { id: b.id }, data: { overstayFormalNoticeAt: new Date(Date.now() - 9 * DAY) } });
    const blocked = await book(b.site, b.cyclist.token, 311);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error).toMatch(/Paiements/);

    await api().post(`/api/payments/${b.id}/overstay/confirm`).set(auth(b.cyclist.token));
    expect((await book(b.site, b.cyclist.token, 312)).status).toBe(201);
  });

  it('abandonne à la prescription (2 ans) et lève la restriction', async () => {
    const b = await overstayDue();
    const old = new Date(Date.now() - 2 * 366 * DAY);
    await prisma.reservation.update({
      where: { id: b.id },
      data: { overstayDueAt: old, overstayReminders: 2, overstayFormalNoticeAt: old },
    });
    expect(await writeOffPrescribedOverstays()).toBeGreaterThanOrEqual(1);
    const r = await prisma.reservation.findUniqueOrThrow({ where: { id: b.id } });
    expect(r.overstayStatus).toBe('waived');
    expect(await prisma.auditLog.findFirst({ where: { action: 'overstay.write_off', targetId: b.id } })).not.toBeNull();
    expect((await book(b.site, b.cyclist.token, 320)).status).toBe(201);
  });

  it('signale aux admins le suivi manuel à partir de 50 €', async () => {
    const b = await overstayDue();
    await prisma.reservation.update({ where: { id: b.id }, data: { overstayAmount: 60, overstayReminders: 2 } });
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    const list = await api().get('/api/admin/overstays').query({ limit: 200 }).set(auth(admin.token));
    const row = list.body.overstays.find((o: { id: string }) => o.id === b.id);
    expect(row).toMatchObject({ manual_follow_up: true, overstay_restricted: false });
  });
});

describe('pénalité non couverte (§ 7.2)', () => {
  it('est facturée après 60 jours sans versement, une seule fois', async () => {
    const site = await createApprovedConcierge(5);
    const p = await hostCancels(site, 330);
    await prisma.hostPenalty.update({ where: { id: p.id }, data: { createdAt: new Date(Date.now() - 61 * DAY) } });
    await runPenaltyRecovery();
    const invoiced = await prisma.hostPenalty.findUniqueOrThrow({ where: { id: p.id } });
    expect(invoiced.invoicedAt).toBeInstanceOf(Date);
    expect(invoiced.dueAt!.getTime() - invoiced.invoicedAt!.getTime()).toBe(30 * DAY);
    await runPenaltyRecovery();
    expect(await prisma.auditLog.count({ where: { action: 'penalty.invoice', targetId: p.id } })).toBe(1);
  });

  it("met en demeure à l'échéance, bloque les nouveaux sites, et le paiement en ligne les rouvre", async () => {
    const site = await createApprovedConcierge(5);
    const p = await hostCancels(site, 331);
    await prisma.hostPenalty.update({
      where: { id: p.id },
      data: { invoicedAt: new Date(Date.now() - 31 * DAY), dueAt: new Date(Date.now() - DAY) },
    });
    await runPenaltyRecovery();
    expect((await prisma.hostPenalty.findUniqueOrThrow({ where: { id: p.id } })).formalNoticeAt).toBeInstanceOf(Date);
    expect((await newSite(site.owner.token)).status).toBe(403);

    const intent = await api().post(`/api/penalties/${p.id}/payment/intent`).set(auth(site.owner.token));
    expect(intent.body).toMatchObject({ mock: true, amount: Number(p.amount) });
    const paid = await api().post(`/api/penalties/${p.id}/payment/confirm`).set(auth(site.owner.token));
    expect(paid.status).toBe(200);
    expect(paid.body).toMatchObject({ status: 'settled', paid_amount: Number(p.amount), remaining_amount: 0 });
    // Rejouable sans seconde écriture.
    await api().post(`/api/penalties/${p.id}/payment/confirm`).set(auth(site.owner.token));
    const ledger = await prisma.ledgerEntry.findMany({ where: { account: 'host_payment', reference: { startsWith: 'PEN-' }, ownerId: site.owner.userId } });
    expect(ledger).toHaveLength(1);
    const summary = await api().get('/api/admin/ledger').query({ limit: 1 }).set(auth(site.admin.token));
    expect(summary.body.reconciled).toBe(true);

    expect((await newSite(site.owner.token)).status).toBe(201);
  });

  it("ne bloque pas l'hôte qui n'a pas accepté les nouvelles CGU", async () => {
    const site = await createApprovedConcierge(5);
    const p = await hostCancels(site, 332);
    await prisma.user.update({ where: { id: site.owner.userId }, data: { termsVersion: OLD_TERMS } });
    await prisma.hostPenalty.update({ where: { id: p.id }, data: { invoicedAt: new Date(), dueAt: new Date(), formalNoticeAt: new Date() } });
    expect((await newSite(site.owner.token)).status).toBe(201);
  });

  it("n'est payable que par son hôte", async () => {
    const site = await createApprovedConcierge(5);
    const p = await hostCancels(site, 333);
    const other = await signup('owner');
    expect((await api().post(`/api/penalties/${p.id}/payment/intent`).set(auth(other.token))).status).toBe(404);
  });

  it('est facturée à la fermeture du compte, qui attend son paiement', async () => {
    const site = await createApprovedConcierge(5);
    const p = await hostCancels(site, 334);
    const res = await api().delete('/api/profiles/me').set(auth(site.owner.token)).send({ password: TEST_PASSWORD });
    expect(res.status).toBe(409);
    expect((await prisma.hostPenalty.findUniqueOrThrow({ where: { id: p.id } })).invoicedAt).toBeInstanceOf(Date);
  });
});

describe('annulations répétées (§ 7.3)', () => {
  it('avertit à la deuxième annulation, puis seul un admin suspend, après les observations', async () => {
    const site = await createApprovedConcierge(5);
    await hostCancels(site, 340);
    const before = sentEmails.length;
    await hostCancels(site, 341);
    expect(sentEmails.slice(before).some((m) => m.subject.startsWith('Avertissement') && m.subject.includes(site.concierge.name))).toBe(true);

    const early = await api().post(`/api/concierges/${site.concierge.id}/sanction-notice`).set(auth(site.admin.token)).send({ reason: 'Annulations répétées ce trimestre' });
    expect(early.status).toBe(409); // moins de 3

    await hostCancels(site, 342);
    // Pas de suspension automatique.
    expect((await prisma.conciergeService.findUniqueOrThrow({ where: { id: site.concierge.id } })).suspendedUntil).toBeNull();

    const flagged = await api().get('/api/admin/sanctions').set(auth(site.admin.token));
    expect(flagged.body.sites.find((s: { id: string }) => s.id === site.concierge.id)).toMatchObject({ cancellations: 3 });

    const notice = await api().post(`/api/concierges/${site.concierge.id}/sanction-notice`).set(auth(site.admin.token)).send({ reason: 'Trois annulations en 90 jours' });
    expect(notice.status).toBe(200);
    const tooSoon = await api().post(`/api/concierges/${site.concierge.id}/suspend`).set(auth(site.admin.token)).send({ reason: 'Observations insuffisantes' });
    expect(tooSoon.status).toBe(409);

    await prisma.conciergeService.update({ where: { id: site.concierge.id }, data: { sanctionNoticeAt: new Date(Date.now() - 8 * DAY) } });
    const cyclist = await signup('cyclist');
    const kept = await book(site, cyclist.token, 350);
    await api().post(`/api/payments/${kept.body.id}/confirm`).set(auth(cyclist.token));

    const suspended = await api().post(`/api/concierges/${site.concierge.id}/suspend`).set(auth(site.admin.token)).send({ reason: 'Observations insuffisantes' });
    expect(suspended.status).toBe(200);
    expect(suspended.body.suspended_until).toBeTruthy();

    expect((await book(site, cyclist.token, 351)).status).toBe(409);
    const list = await api().get('/api/concierges');
    expect(list.body.some((c: { id: string }) => c.id === site.concierge.id)).toBe(false);
    // Les réservations payées restent.
    expect((await prisma.reservation.findUniqueOrThrow({ where: { id: kept.body.id } })).status).toBe('confirmed');
    // Le motif n'est visible que de l'hôte (et des admins).
    const pub = await api().get(`/api/concierges/${site.concierge.id}`);
    expect(pub.body.suspension_reason).toBeUndefined();
    const mine = await api().get('/api/concierges/mine').set(auth(site.owner.token));
    expect(mine.body.find((c: { id: string }) => c.id === site.concierge.id).suspension_reason).toBe('Observations insuffisantes');

    const lifted = await api().post(`/api/concierges/${site.concierge.id}/unsuspend`).set(auth(site.admin.token)).send({ reason: 'Situation régularisée par l’hôte' });
    expect(lifted.status).toBe(200);
    expect((await book(site, cyclist.token, 352)).status).toBe(201);
  });

  it("n'ouvre pas de procédure contre un hôte qui n'a pas accepté les nouvelles CGU", async () => {
    const site = await createApprovedConcierge(5);
    for (const d of [360, 361, 362]) await hostCancels(site, d);
    await prisma.user.update({ where: { id: site.owner.userId }, data: { termsVersion: OLD_TERMS } });
    const res = await api().post(`/api/concierges/${site.concierge.id}/sanction-notice`).set(auth(site.admin.token)).send({ reason: 'Trois annulations en 90 jours' });
    expect(res.status).toBe(409);
  });

  it('ne compte pas une pénalité remise (force majeure)', async () => {
    const site = await createApprovedConcierge(5);
    const p = await hostCancels(site, 370);
    await hostCancels(site, 371);
    await api().post(`/api/penalties/${p.id}/waive`).set(auth(site.admin.token)).send({ reason: 'Inondation' });
    await hostCancels(site, 372);
    const res = await api().post(`/api/concierges/${site.concierge.id}/sanction-notice`).set(auth(site.admin.token)).send({ reason: 'Trois annulations en 90 jours' });
    expect(res.status).toBe(409);
  });
});
