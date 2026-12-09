import { randomUUID } from 'node:crypto';
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import type Stripe from 'stripe';

// Lot F — intégrité de l'argent et des réservations (revue du 2026-12-06) :
// F1. conditions (tarifs, politique d'annulation) figées sur la réservation ;
// F2. effacement refusé tant que des revenus sont dus à l'hôte ou qu'un dépassement est impayé ;
// F3. facture de pass payée après résiliation : remboursée, sans période ni vente ;
// F4. check-in conditionnel (code à usage unique, réservation encore valable) ;
// F5. litige : un seul ouvert par réservation, rejet conditionnel.
const { stripe, stripeState } = vi.hoisted(() => ({
  stripe: {
    refunds: { create: vi.fn(), list: vi.fn() },
    invoicePayments: { list: vi.fn() },
    paymentIntents: { retrieve: vi.fn(), cancel: vi.fn() },
  },
  stripeState: { enabled: false },
}));
vi.mock('../src/stripe.js', async (original) => ({
  ...(await original<typeof import('../src/stripe.js')>()),
  getStripe: () => (stripeState.enabled ? stripe : null),
}));

import { api, signup, auth, createApprovedConcierge, pinCommissionRate, TEST_PASSWORD } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { ensurePassPlans } from '../src/passPlans.js';
import { onInvoicePaid } from '../src/passes.js';

const RUN = randomUUID().slice(0, 8);
const HOUR = 3_600_000;

/** Réservation payée (mode mock) de `hours` h, qui commence dans `startInHours` heures (site à 2 €/h, 15 €/j). */
async function paidBooking(startInHours: number, hours = 2) {
  stripeState.enabled = false;
  const { concierge, owner, admin } = await createApprovedConcierge(3);
  const cyclist = await signup('cyclist');
  const start = Date.now() + startInHours * HOUR;
  const r = await api()
    .post('/api/reservations')
    .set(auth(cyclist.token))
    .send({ concierge_id: concierge.id, start_date: new Date(start).toISOString(), end_date: new Date(start + hours * HOUR).toISOString() });
  expect(r.status).toBe(201);
  const paid = await api().post(`/api/payments/${r.body.id}/confirm`).set(auth(cyclist.token));
  expect(paid.body.payment_status).toBe('paid');
  return { id: r.body.id as string, concierge, owner, admin, cyclist, total: Number(r.body.total_amount) };
}

/** Décale la réservation pour qu'elle ait commencé il y a `hoursAgo` heures (même durée). */
async function startedAgo(id: string, hoursAgo: number) {
  const r = await prisma.reservation.findUniqueOrThrow({ where: { id } });
  const shift = r.startDate.getTime() - (Date.now() - hoursAgo * HOUR);
  await prisma.reservation.update({
    where: { id },
    data: { startDate: new Date(r.startDate.getTime() - shift), endDate: new Date(r.endDate.getTime() - shift) },
  });
}

/** L'hôte change ses conditions après coup (directement en base : la fiche repasserait en modération). */
const hostChangesTerms = (siteId: string) =>
  prisma.conciergeService.update({
    where: { id: siteId },
    data: { hourlyRate: 50, dailyRate: 200, cancellationCutoffHours: 240, cancellationFeeRate: 1 },
  });

const erase = (token: string) => api().delete('/api/profiles/me').set(auth(token)).send({ password: TEST_PASSWORD });

describe('Lot F — intégrité', () => {
  beforeAll(async () => {
    await ensurePassPlans();
    await pinCommissionRate(0.15, 0);
  });
  beforeEach(() => {
    stripeState.enabled = false;
    stripe.refunds.create.mockReset().mockResolvedValue({ id: 're_1' });
    stripe.refunds.list.mockReset().mockResolvedValue({ data: [] });
    stripe.invoicePayments.list.mockReset().mockResolvedValue({ data: [] });
    stripe.paymentIntents.retrieve.mockReset();
    stripe.paymentIntents.cancel.mockReset().mockResolvedValue({});
  });

  describe('F1 — conditions figées à la réservation', () => {
    it('enregistre tarifs et politique du site au moment de réserver, et les expose', async () => {
      const b = await paidBooking(72);
      const r = await prisma.reservation.findUniqueOrThrow({ where: { id: b.id } });
      expect(Number(r.bookedHourlyRate)).toBe(2);
      expect(Number(r.bookedDailyRate)).toBe(15);
      expect(r.bookedCancellationCutoffHours).toBe(24);
      expect(Number(r.bookedCancellationFeeRate)).toBe(0);
      const listed = await api().get(`/api/reservations/${b.id}`).set(auth(b.cyclist.token));
      expect(listed.body).toMatchObject({
        booked_hourly_rate: 2,
        booked_daily_rate: 15,
        booked_cancellation_cutoff_hours: 24,
        booked_cancellation_fee_rate: 0,
      });
    });

    it('rembourse l’annulation selon la politique acceptée, même si l’hôte la durcit ensuite', async () => {
      const b = await paidBooking(12); // dans le délai de 24 h, mais frais acceptés : 0 %
      await hostChangesTerms(b.concierge.id); // 100 % de frais, délai de 10 jours
      const res = await api().post(`/api/reservations/${b.id}/cancel`).set(auth(b.cyclist.token));
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ refund_amount: b.total, payment_status: 'refunded' });
    });

    it('calcule les frais de non-présentation au tarif réservé', async () => {
      const b = await paidBooking(1, 4); // 4 h à 2 €/h = 8 €
      await startedAgo(b.id, 3);
      await hostChangesTerms(b.concierge.id); // 50 €/h
      for (const channel of ['sms', 'phone']) {
        expect((await api().post(`/api/reservations/${b.id}/contact-attempts`).set(auth(b.owner.token)).send({ channel })).status).toBe(201);
      }
      const res = await api().post(`/api/reservations/${b.id}/no-show`).set(auth(b.owner.token)).send({ note: 'Place vide' });
      expect(res.status).toBe(200);
      // Sans photo : première heure, au tarif de la réservation (2 €), pas au tarif d'aujourd'hui.
      expect(res.body).toMatchObject({ cancellation_fee: 2, refund_amount: 6 });
    });

    it('facture le dépassement au tarif réservé', async () => {
      const b = await paidBooking(1, 2);
      await startedAgo(b.id, 3.5); // fin il y a 1 h 30 : 2 h entamées après la tolérance
      await prisma.reservation.update({ where: { id: b.id }, data: { status: 'in_progress' } });
      await hostChangesTerms(b.concierge.id);
      const res = await api().post('/api/validation/check-out').set(auth(b.owner.token)).send({ reservation_id: b.id });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ surcharge: 4, overstay_hours: 2, billable: true });
    });
  });

  describe('F2 — effacement et sommes dues', () => {
    it('refuse d’effacer un hôte à qui des revenus sont dus, puis l’accepte une fois versés', async () => {
      const b = await paidBooking(72);
      await prisma.profile.update({ where: { id: b.owner.userId }, data: { stripeAccountId: 'acct_test_f2' } });
      await prisma.reservation.update({ where: { id: b.id }, data: { status: 'completed' } });

      const refused = await erase(b.owner.token);
      expect(refused.status).toBe(409);
      expect(refused.body.error).toContain('revenus');
      expect(await prisma.user.findUniqueOrThrow({ where: { id: b.owner.userId } })).toMatchObject({ email: b.owner.email });

      expect((await api().post('/api/payouts/run').set(auth(b.admin.token)).send({ auto_process: true })).status).toBe(201);
      expect((await erase(b.owner.token)).status).toBe(204);
    });

    it('refuse d’effacer un cycliste dont un dépassement reste à régler', async () => {
      const b = await paidBooking(1, 2);
      await startedAgo(b.id, 3.5);
      await prisma.reservation.update({ where: { id: b.id }, data: { status: 'in_progress' } });
      expect((await api().post('/api/validation/check-out').set(auth(b.owner.token)).send({ reservation_id: b.id })).body.billable).toBe(true);

      const refused = await erase(b.cyclist.token);
      expect(refused.status).toBe(409);
      expect(refused.body.error).toContain('dépassement');

      const waived = await api().post(`/api/reservations/${b.id}/overstay/waive`).set(auth(b.owner.token)).send({ reason: 'Geste commercial' });
      expect(waived.status).toBe(200);
      expect((await erase(b.cyclist.token)).status).toBe(204);
    });
  });

  describe('F3 — facture de pass payée après résiliation', () => {
    /** Pass mensuel payé (mode mock) puis résilié : il couvrait jusqu'à `endsAt`. */
    async function cancelledPass() {
      stripeState.enabled = false;
      const owner = await signup('owner');
      const admin = await signup('admin', { adminCode: process.env.ADMIN_SIGNUP_CODE || 'SECRET-ADMIN-CODE' });
      const site = await api().post('/api/concierges').set(auth(owner.token)).send({
        name: `LotF-${RUN}-${Date.now()}`, address: '1 rue du Pass', city: 'Lyon', postal_code: '69001',
        hourly_rate: 2, daily_rate: 6, monthly_rate: 24.9, capacity: 3,
      });
      await api().post(`/api/concierges/${site.body.id}/approve`).set(auth(admin.token));
      const cyclist = await signup('cyclist');
      const sub = await api().post('/api/passes').set(auth(cyclist.token)).send({ plan_code: 'monthly', concierge_id: site.body.id, immediate_start: true });
      expect(sub.status).toBe(201);
      const subscriptionId = `sub_f3_${RUN}_${randomUUID().slice(0, 6)}`;
      const pass = await prisma.pass.update({
        where: { id: sub.body.pass.id },
        data: { status: 'cancelled', autoRenew: false, stripeSubscriptionId: subscriptionId },
      });
      return { pass, subscriptionId };
    }
    const invoice = (id: string, subscription: string, start: Date, end: Date) =>
      ({
        id,
        amount_paid: 2490,
        parent: { subscription_details: { subscription } },
        lines: { data: [{ period: { start: Math.floor(start.getTime() / 1000), end: Math.floor(end.getTime() / 1000) } }] },
      }) as unknown as Stripe.Invoice;

    it('rembourse la facture d’une période que le pass résilié ne couvre plus, sans période ni vente', async () => {
      const { pass, subscriptionId } = await cancelledPass();
      const endsAt = pass.endsAt!;
      const invoiceId = `in_f3_${RUN}_${randomUUID().slice(0, 6)}`;
      stripeState.enabled = true;
      stripe.invoicePayments.list.mockResolvedValue({ data: [{ payment: { payment_intent: `pi_${invoiceId}` } }] });

      const late = invoice(invoiceId, subscriptionId, endsAt, new Date(endsAt.getTime() + 30 * 86_400_000));
      await onInvoicePaid(late);
      await onInvoicePaid(late); // webhook rejoué : rien de plus

      expect(stripe.refunds.create).toHaveBeenCalledTimes(1);
      expect(stripe.refunds.create).toHaveBeenCalledWith(
        { payment_intent: `pi_${invoiceId}`, amount: 2490, metadata: { source: 'bikeconciergerie', kind: 'orphan' } },
        { idempotencyKey: `pass_orphan_${invoiceId}` },
      );
      expect(await prisma.reservation.count({ where: { stripeInvoiceId: invoiceId } })).toBe(0);
      expect(await prisma.pass.findUniqueOrThrow({ where: { id: pass.id } })).toMatchObject({ status: 'cancelled' });
      const audits = await prisma.auditLog.findMany({ where: { action: 'pass.orphan_refund', targetId: pass.id } });
      expect(audits).toHaveLength(1);
      expect(audits[0].metadata).toMatchObject({ invoice_id: invoiceId, amount: 24.9 });
    });

    it('écrit normalement une facture en retard pour une période que le pass couvrait', async () => {
      const { pass, subscriptionId } = await cancelledPass();
      const invoiceId = `in_f3_${RUN}_${randomUUID().slice(0, 6)}`;
      stripeState.enabled = true;
      await onInvoicePaid(invoice(invoiceId, subscriptionId, pass.startsAt!, pass.endsAt!));
      expect(stripe.refunds.create).not.toHaveBeenCalled();
      expect(await prisma.reservation.count({ where: { stripeInvoiceId: invoiceId } })).toBe(1);
    });

    it('sans Stripe (mode simulé), trace sans rien écrire', async () => {
      const { pass, subscriptionId } = await cancelledPass();
      const invoiceId = `in_f3_${RUN}_${randomUUID().slice(0, 6)}`;
      await onInvoicePaid(invoice(invoiceId, subscriptionId, pass.endsAt!, new Date(pass.endsAt!.getTime() + 30 * 86_400_000)));
      expect(await prisma.reservation.count({ where: { stripeInvoiceId: invoiceId } })).toBe(0);
      expect(await prisma.auditLog.count({ where: { action: 'pass.orphan_refund', targetId: pass.id } })).toBe(1);
    });
  });

  describe('F4 — check-in conditionnel', () => {
    const pinOf = async (id: string) => (await prisma.validationCode.findUniqueOrThrow({ where: { reservationId: id } })).pinCode;

    it('un check-in et une annulation simultanés : un seul aboutit, l’état reste cohérent', async () => {
      const b = await paidBooking(48);
      const pin = await pinOf(b.id);
      const [checkIn, cancel] = await Promise.all([
        api().post('/api/validation/check-in/pin').set(auth(b.owner.token)).send({ pin_code: pin }),
        api().post(`/api/reservations/${b.id}/cancel`).set(auth(b.cyclist.token)),
      ]);
      const ok = [checkIn.status, cancel.status].filter((s) => s === 200);
      expect(ok).toHaveLength(1);
      const r = await prisma.reservation.findUniqueOrThrow({ where: { id: b.id }, include: { validationCode: true } });
      if (checkIn.status === 200) {
        expect(r).toMatchObject({ status: 'in_progress', paymentStatus: 'paid' });
      } else {
        expect(r.status).toBe('cancelled');
        expect(r.validationCode?.isValidated).toBe(false);
      }
    });

    it('deux check-in simultanés du même code : un seul passe', async () => {
      const b = await paidBooking(48);
      const pin = await pinOf(b.id);
      const send = () => api().post('/api/validation/check-in/pin').set(auth(b.owner.token)).send({ pin_code: pin });
      const statuses = (await Promise.all([send(), send()])).map((r) => r.status).sort();
      expect(statuses[0]).toBe(200);
      expect([404, 409]).toContain(statuses[1]);
    });

    it('refuse (409) le check-in d’une réservation remboursée entre-temps, sans consommer le code', async () => {
      const b = await paidBooking(48);
      const code = await prisma.validationCode.findUniqueOrThrow({ where: { reservationId: b.id } });
      // Réservation devenue non valable (remboursée) sans que le code ait été touché.
      await prisma.reservation.update({ where: { id: b.id }, data: { paymentStatus: 'refunded' } });
      const res = await api().post('/api/validation/check-in/qr').set(auth(b.owner.token)).send({ qr_code: code.qrCode });
      expect(res.status).toBe(409);
      expect(await prisma.validationCode.findUniqueOrThrow({ where: { id: code.id } })).toMatchObject({ isValidated: false });
    });

    it('deux check-out simultanés : un seul écrit le dépassement', async () => {
      const b = await paidBooking(1, 2);
      await startedAgo(b.id, 3.5);
      await prisma.reservation.update({ where: { id: b.id }, data: { status: 'in_progress' } });
      const send = () => api().post('/api/validation/check-out').set(auth(b.owner.token)).send({ reservation_id: b.id });
      const statuses = (await Promise.all([send(), send()])).map((r) => r.status).sort();
      expect(statuses).toEqual([200, 409]);
      expect(Number((await prisma.reservation.findUniqueOrThrow({ where: { id: b.id } })).overstayAmount)).toBe(4);
    });
  });

  describe('F5 — litiges', () => {
    const openDispute = (token: string, id: string) =>
      api().post('/api/disputes').set(auth(token)).send({ reservation_id: id, reason: 'Vélo rayé au retrait' });

    it('deux litiges envoyés en même temps : un seul est ouvert', async () => {
      const b = await paidBooking(72);
      const statuses = (await Promise.all([openDispute(b.cyclist.token, b.id), openDispute(b.cyclist.token, b.id)]))
        .map((r) => r.status)
        .sort();
      expect(statuses).toEqual([201, 409]);
      expect(await prisma.dispute.count({ where: { reservationId: b.id, status: 'open' } })).toBe(1);
    });

    it('la base refuse un second litige ouvert sur la même réservation', async () => {
      const b = await paidBooking(72);
      expect((await openDispute(b.cyclist.token, b.id)).status).toBe(201);
      await expect(
        prisma.dispute.create({ data: { reservationId: b.id, cyclistId: b.cyclist.userId, reason: 'Doublon', status: 'open' } }),
      ).rejects.toMatchObject({ code: 'P2002' });
    });

    it('un rejet après arbitrage répond 409 sans rien changer ni tracer', async () => {
      const b = await paidBooking(72);
      const d = await openDispute(b.cyclist.token, b.id);
      const resolved = await api().post(`/api/disputes/${d.body.id}/resolve`).set(auth(b.admin.token)).send({ refund_amount: 1 });
      expect(resolved.status).toBe(200);
      const rejected = await api().post(`/api/disputes/${d.body.id}/reject`).set(auth(b.admin.token)).send({ resolution: 'Trop tard' });
      expect(rejected.status).toBe(409);
      expect(await prisma.dispute.findUniqueOrThrow({ where: { id: d.body.id } })).toMatchObject({ status: 'resolved' });
      expect(await prisma.auditLog.count({ where: { action: 'dispute.reject', targetId: d.body.id } })).toBe(0);
    });

    it('arbitrage et rejet simultanés : un seul tranche le litige', async () => {
      const b = await paidBooking(72);
      const d = await openDispute(b.cyclist.token, b.id);
      const [resolve, reject] = await Promise.all([
        api().post(`/api/disputes/${d.body.id}/resolve`).set(auth(b.admin.token)).send({ refund_amount: 1 }),
        api().post(`/api/disputes/${d.body.id}/reject`).set(auth(b.admin.token)).send({}),
      ]);
      expect([resolve.status, reject.status].sort()).toEqual([200, 409]);
      const final = await prisma.dispute.findUniqueOrThrow({ where: { id: d.body.id } });
      const refunds = await prisma.ledgerEntry.count({ where: { reservationId: b.id, account: 'refund' } });
      if (resolve.status === 200) {
        expect(final.status).toBe('resolved');
        expect(refunds).toBe(1);
      } else {
        expect(final.status).toBe('rejected');
        expect(refunds).toBe(0);
      }
    });
  });
});
