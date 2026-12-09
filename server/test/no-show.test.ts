import { describe, it, expect, beforeAll } from 'vitest';
import { api, signup, auth, ADMIN_CODE, pinCommissionRate, noShowWithPhoto } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { sentEmails } from '../src/email.js';
import { creditNoShowRelets, peakPaidOccupancy } from '../src/noShow.js';
import { anonymizeUser } from '../src/gdpr.js';
import { ensurePassPlans } from '../src/passPlans.js';

// P1-11 — non-présentation (DECISIONS_JURIDIQUES § 2.2-2.3) : deux tentatives de contact
// tracées avant le constat ; frais réduits si la place libérée est relouée.
// Taux épinglé à 15 % : tarifs 2 €/h et 15 €/jour.

const HOUR = 3_600_000;

async function site(capacity = 5) {
  const admin = await signup('admin', { adminCode: ADMIN_CODE });
  const owner = await signup('owner');
  const c = await api()
    .post('/api/concierges')
    .set(auth(owner.token))
    .send({
      name: `NoShow-${Date.now()}`, address: '1 rue N', city: 'Lyon', postal_code: '69001',
      hourly_rate: 2, daily_rate: 15, capacity,
    });
  await api().post(`/api/concierges/${c.body.id}/approve`).set(auth(admin.token));
  return { admin, owner, conciergeId: c.body.id as string };
}

/** Réserve et paie `hours` heures à partir de `startMs` pour un nouveau cycliste. */
async function book(conciergeId: string, startMs: number, hours: number) {
  const cyclist = await signup('cyclist');
  const r = await api()
    .post('/api/reservations')
    .set(auth(cyclist.token))
    .send({
      concierge_id: conciergeId,
      start_date: new Date(startMs).toISOString(),
      end_date: new Date(startMs + hours * HOUR).toISOString(),
    });
  expect(r.status).toBe(201);
  const paid = await api().post(`/api/payments/${r.body.id}/confirm`).set(auth(cyclist.token));
  expect(paid.status).toBe(200);
  return { cyclist, id: r.body.id as string };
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

const contact = (token: string, id: string, body: Record<string, unknown>) =>
  api().post(`/api/reservations/${id}/contact-attempts`).set(auth(token)).send(body);
const noShow = (token: string, id: string) =>
  api().post(`/api/reservations/${id}/no-show`).set(auth(token)).send({ note: 'Place vide, aucune nouvelle' });

/** Réservation de 12 h (24 €) commencée il y a 3 h, non présentée, constatée : 12 € retenus. */
async function noShowOn(conciergeId: string, owner: { token: string }) {
  const b = await book(conciergeId, Date.now() + 26 * HOUR, 12);
  await startedAgo(b.id, 3);
  expect((await contact(owner.token, b.id, { channel: 'sms' })).status).toBe(201);
  expect((await contact(owner.token, b.id, { channel: 'phone' })).status).toBe(201);
  // Photo jointe et attestée : barème complet (Décision 2), 12 € retenus.
  const res = await noShowWithPhoto(owner.token, b.id);
  expect(res.body).toMatchObject({ cancellation_fee: 12, refund_amount: 12 });
  return b;
}

async function ledgerOf(adminToken: string, reservationId: string) {
  const body = (await api().get('/api/admin/ledger').query({ limit: 500 }).set(auth(adminToken))).body;
  const sum = (account: string) =>
    body.entries
      .filter((e: { reservation_id: string; account: string }) => e.reservation_id === reservationId && e.account === account)
      .reduce((s: number, e: { amount: number }) => s + Number(e.amount), 0);
  return { reconciled: body.reconciled as boolean, sum };
}

/** Le paiement lance aussi l'examen en tâche de fond : on attend que la relocation soit tranchée. */
async function settledRelet(reletReservationId: string) {
  for (let i = 0; i < 50; i++) {
    await creditNoShowRelets();
    const row = await prisma.noShowRelet.findUnique({ where: { reletReservationId } });
    if (row && row.status !== 'pending') return row;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('relocation non traitée');
}

beforeAll(async () => {
  await pinCommissionRate(0.15, 0);
});

describe('tentatives de contact (§ 2.3)', () => {
  it('sont exigées, deux au moins, avant le constat', async () => {
    const s = await site();
    const b = await book(s.conciergeId, Date.now() + 26 * HOUR, 12);

    // Avant l'heure de début, le cycliste n'est pas en retard.
    expect((await contact(s.owner.token, b.id, { channel: 'sms' })).status).toBe(409);
    await startedAgo(b.id, 3);

    const mailsBefore = sentEmails.length;
    const first = await contact(s.owner.token, b.id, { channel: 'email', note: 'Relance automatique' });
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ channel: 'email', attempts: 1, required: 2 });
    const mail = sentEmails.slice(mailsBefore).find((m) => m.to === b.cyclist.email);
    expect(mail?.subject).toContain('Votre hôte vous attend');
    expect(mail?.html).not.toContain('Relance automatique'); // la note de l'hôte reste au journal

    const refused = await noShow(s.owner.token, b.id);
    expect(refused.status).toBe(409);
    expect(refused.body.error).toContain('2 tentatives');

    expect((await contact(s.owner.token, b.id, { channel: 'phone', note: 'Messagerie' })).status).toBe(201);
    const listed = await api().get(`/api/reservations/${b.id}/contact-attempts`).set(auth(s.owner.token));
    expect(listed.body.map((c: { channel: string }) => c.channel)).toEqual(['email', 'phone']);
    const agenda = await api()
      .get('/api/reservations')
      .query({ scope: 'owner', concierge_id: s.conciergeId })
      .set(auth(s.owner.token));
    expect(agenda.body.find((r: { id: string }) => r.id === b.id).no_show_contacts).toBe(2);

    const audit = await prisma.auditLog.findMany({ where: { action: 'reservation.contact_attempt', targetId: b.id } });
    expect(audit).toHaveLength(2);
    expect(JSON.stringify(audit.map((a) => a.metadata))).not.toContain('Messagerie');

    expect((await noShow(s.owner.token, b.id)).status).toBe(200);
    // Clôturée : plus de tentative à tracer.
    expect((await contact(s.owner.token, b.id, { channel: 'sms' })).status).toBe(409);
  });

  it("est réservée à l'hôte du site (ou un admin), sur un canal connu, en nombre borné", async () => {
    const s = await site();
    const b = await book(s.conciergeId, Date.now() + 26 * HOUR, 12);
    await startedAgo(b.id, 3);
    const stranger = await signup('owner');
    expect((await contact(stranger.token, b.id, { channel: 'sms' })).status).toBe(403);
    expect((await contact(b.cyclist.token, b.id, { channel: 'sms' })).status).toBe(403);
    expect((await api().get(`/api/reservations/${b.id}/contact-attempts`).set(auth(stranger.token))).status).toBe(403);
    expect((await contact(s.owner.token, b.id, { channel: 'pigeon' })).status).toBe(400);
    expect((await contact(s.admin.token, b.id, { channel: 'sms' })).status).toBe(201);
    for (let i = 0; i < 4; i++) expect((await contact(s.owner.token, b.id, { channel: 'phone' })).status).toBe(201);
    expect((await contact(s.owner.token, b.id, { channel: 'phone' })).status).toBe(409);
  });

  it("figurent dans l'export du cycliste et perdent leur note à l'effacement", async () => {
    const s = await site();
    const b = await book(s.conciergeId, Date.now() + 26 * HOUR, 12);
    await startedAgo(b.id, 3);
    await contact(s.owner.token, b.id, { channel: 'sms', note: 'Numéro 06 sur répondeur' });
    await contact(s.owner.token, b.id, { channel: 'phone' });
    await noShow(s.owner.token, b.id);

    const exported = await api().get('/api/profiles/me/export').set(auth(b.cyclist.token));
    expect(JSON.stringify(exported.body)).toContain('Numéro 06 sur répondeur');

    await anonymizeUser(b.cyclist.userId);
    const notes = await prisma.noShowContact.findMany({ where: { reservationId: b.id } });
    expect(notes).toHaveLength(2);
    expect(notes.every((n) => n.note === null)).toBe(true);
  });
});

describe('place relouée (§ 2.2)', () => {
  it("mesure l'occupation maximale, pas la somme des chevauchements", async () => {
    const s = await site(5);
    const t0 = Date.now() + 200 * HOUR;
    await book(s.conciergeId, t0, 2);
    await book(s.conciergeId, t0 + 2 * HOUR, 2); // succède à la première : une seule place
    expect(await peakPaidOccupancy(s.conciergeId, new Date(t0), new Date(t0 + 4 * HOUR))).toBe(1);
    await book(s.conciergeId, t0 + HOUR, 2);
    expect(await peakPaidOccupancy(s.conciergeId, new Date(t0), new Date(t0 + 4 * HOUR))).toBe(2);
  });

  it('réduit les frais de ce que la relocation rapporte, sans jamais dépasser les frais retenus', async () => {
    const s = await site(1);
    const absent = await noShowOn(s.conciergeId, s.owner); // 12 € retenus jusqu'à H+9

    // Relocation de 4 h (8 €) dans le créneau abandonné, site complet : 8 € rendus.
    const mailsBefore = sentEmails.length;
    const relet = await book(s.conciergeId, Date.now() + HOUR, 4);
    const row = await settledRelet(relet.id);
    expect(row).toMatchObject({ status: 'refunded', noShowReservationId: absent.id });
    expect(Number(row.amount)).toBe(8);

    let r = await prisma.reservation.findUniqueOrThrow({ where: { id: absent.id }, include: { commission: true } });
    expect(r.paymentStatus).toBe('partially_refunded');
    expect(r.status).toBe('cancelled');
    expect(Number(r.commission!.platformAmount) + Number(r.commission!.ownerPayoutAmount)).toBeCloseTo(4, 5);
    const ledger = await ledgerOf(s.admin.token, absent.id);
    expect(ledger.reconciled).toBe(true);
    expect(ledger.sum('refund')).toBeCloseTo(20, 5); // 12 au constat + 8
    expect(ledger.sum('platform_commission')).toBeCloseTo(0, 5);
    expect(ledger.sum('cancellation_fee')).toBeCloseTo(0.6, 5); // 15 % des 4 € encore retenus
    const mail = sentEmails.slice(mailsBefore).find((m) => m.to === absent.cyclist.email);
    expect(mail?.subject).toContain('Frais de non-présentation réduits');
    const audit = await prisma.auditLog.findFirst({ where: { action: 'reservation.no_show_relet', targetId: absent.id } });
    expect(audit?.metadata).toMatchObject({ refund_amount: 8, relet_reservation_id: relet.id });

    // Seconde relocation de 4 h (8 €) : il ne reste que 4 € de frais, rendus en totalité.
    const again = await book(s.conciergeId, Date.now() + 5 * HOUR, 4);
    const second = await settledRelet(again.id);
    expect(Number(second.amount)).toBe(4);
    r = await prisma.reservation.findUniqueOrThrow({ where: { id: absent.id }, include: { commission: true } });
    expect(r.paymentStatus).toBe('refunded');
    expect((await ledgerOf(s.admin.token, absent.id)).reconciled).toBe(true);

    // Rejouer ne rembourse rien de plus.
    expect(await creditNoShowRelets()).toBe(0);
    expect(await prisma.noShowRelet.count({ where: { noShowReservationId: absent.id, status: 'refunded' } })).toBe(2);
  });

  it("ne réduit rien si la place n'était pas nécessaire ou si la réservation précède le constat", async () => {
    // Site de 2 places : la relocation tient sans la place libérée.
    const roomy = await site(2);
    const absent = await noShowOn(roomy.conciergeId, roomy.owner);
    const extra = await book(roomy.conciergeId, Date.now() + HOUR, 4);
    expect((await settledRelet(extra.id)).status).toBe('void');
    const r = await prisma.reservation.findUniqueOrThrow({ where: { id: absent.id } });
    expect(r.paymentStatus).toBe('partially_refunded');
    expect((await prisma.commission.findUniqueOrThrow({ where: { reservationId: absent.id } })).status).not.toBe('refunded');

    // Site d'une place : réservation prise avant le constat (la place n'était pas libre pour elle).
    const s = await site(2);
    const early = await book(s.conciergeId, Date.now() + 2 * HOUR, 4);
    const b = await book(s.conciergeId, Date.now() + 26 * HOUR, 24);
    await startedAgo(b.id, 3);
    await prisma.conciergeService.update({ where: { id: s.conciergeId }, data: { availableCapacity: 1 } });
    await contact(s.owner.token, b.id, { channel: 'sms' });
    await contact(s.owner.token, b.id, { channel: 'phone' });
    expect((await noShow(s.owner.token, b.id)).status).toBe(200);
    await creditNoShowRelets();
    expect(await prisma.noShowRelet.findUnique({ where: { reletReservationId: early.id } })).toBeNull();
  });

  it("lot AC (M5) : le renouvellement d'un pass souscrit avant le constat n'est pas une relocation", async () => {
    const s = await site(1);
    const absent = await noShowOn(s.conciergeId, s.owner);
    await ensurePassPlans();
    const plan = await prisma.passPlan.findFirstOrThrow();

    /** Période de pass réservée et payée dans le créneau abandonné, pour un pass créé à `createdAt`. */
    async function passPeriod(startMs: number, createdAt: Date) {
      const cyclist = await signup('cyclist');
      const pass = await prisma.pass.create({
        data: { userId: cyclist.userId, planId: plan.id, conciergeId: s.conciergeId, status: 'active', autoRenew: true, createdAt },
      });
      const r = await api()
        .post('/api/reservations')
        .set(auth(cyclist.token))
        .send({ concierge_id: s.conciergeId, start_date: new Date(startMs).toISOString(), end_date: new Date(startMs + 4 * HOUR).toISOString() });
      expect(r.status).toBe(201);
      await prisma.reservation.update({ where: { id: r.body.id }, data: { passId: pass.id } });
      expect((await api().post(`/api/payments/${r.body.id}/confirm`).set(auth(cyclist.token))).status).toBe(200);
      return r.body.id as string;
    }

    // Pass souscrit avant le constat : sa période renouvelée occupait déjà la place.
    const renewal = await passPeriod(Date.now() + HOUR, new Date(Date.now() - 48 * HOUR));
    await creditNoShowRelets();
    expect(await prisma.noShowRelet.findUnique({ where: { reletReservationId: renewal } })).toBeNull();
    expect((await prisma.reservation.findUniqueOrThrow({ where: { id: absent.id } })).paymentStatus).toBe('partially_refunded');

    // Pass souscrit après le constat : il a bien pris la place libérée.
    const fresh = await passPeriod(Date.now() + 5 * HOUR, new Date());
    expect((await settledRelet(fresh)).status).toBe('refunded');
  });
});
