import { randomUUID } from 'node:crypto';
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

// Lot A — trous d'argent relevés par la revue du 2026-12-06 :
// 1. une fiche supprimée emportait réservations payées, commissions, pénalités et litiges ;
// 2. une période de pass se « remboursait » au grand-livre sans que Stripe ne rende rien ;
// 3. deux demandes simultanées remboursaient deux fois ;
// 4. annuler une réservation impayée laissait son paiement Stripe ouvert ;
// 5. remboursements et contestations des factures de pass jamais synchronisés ;
// 6. une écriture venue de Stripe pendant un versement en cours faussait ce versement.
const { stripe, stripeState } = vi.hoisted(() => ({
  stripe: {
    refunds: { create: vi.fn(), list: vi.fn() },
    transfers: { createReversal: vi.fn(), listReversals: vi.fn(async () => ({ data: [] })) },
    paymentIntents: { retrieve: vi.fn(), cancel: vi.fn() },
    invoicePayments: { list: vi.fn() },
  },
  stripeState: { enabled: false },
}));
vi.mock('../src/stripe.js', async (original) => ({
  ...(await original<typeof import('../src/stripe.js')>()),
  getStripe: () => (stripeState.enabled ? stripe : null),
}));

import { api, signup, auth, createApprovedConcierge, pinCommissionRate, ADMIN_CODE, endServices } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { ensurePassPlans } from '../src/passPlans.js';
import { refundOrphanPayment, syncExternalRefunds } from '../src/stripeSync.js';

// Identifiants Stripe propres à chaque exécution : la base de test locale est réutilisée
// (`stripe_invoice_id` unique, recherche par PaymentIntent).
const RUN = randomUUID().slice(0, 8);

const HOUR = 3_600_000;

/** Réservation payée (mode mock) de 2 h, qui commence dans `startInHours` heures. */
async function paidBooking(startInHours = 72, capacity = 3) {
  stripeState.enabled = false;
  const { concierge, owner, admin } = await createApprovedConcierge(capacity);
  const cyclist = await signup('cyclist');
  const start = Date.now() + startInHours * HOUR;
  const r = await api()
    .post('/api/reservations')
    .set(auth(cyclist.token))
    .send({ concierge_id: concierge.id, start_date: new Date(start).toISOString(), end_date: new Date(start + 2 * HOUR).toISOString() });
  expect(r.status).toBe(201);
  const paid = await api().post(`/api/payments/${r.body.id}/confirm`).set(auth(cyclist.token));
  expect(paid.body.payment_status).toBe('paid');
  return { id: r.body.id as string, concierge, owner, admin, cyclist };
}

/** Pass mensuel actif (mode mock) : sa première période est une réservation payée. */
async function passPeriod() {
  stripeState.enabled = false;
  const admin = await signup('admin', { adminCode: ADMIN_CODE });
  const owner = await signup('owner');
  const site = await api().post('/api/concierges').set(auth(owner.token)).send({
    name: `LotA-${Date.now()}`, address: '1 rue du Pass', city: 'Lyon', postal_code: '69001',
    hourly_rate: 2, daily_rate: 6, capacity: 5, monthly_rate: 24.9,
  });
  await api().post(`/api/concierges/${site.body.id}/approve`).set(auth(admin.token));
  const cyclist = await signup('cyclist');
  const sub = await api().post('/api/passes').set(auth(cyclist.token)).send({ plan_code: 'monthly', concierge_id: site.body.id, immediate_start: true });
  expect(sub.status).toBe(201);
  const period = await prisma.reservation.findFirstOrThrow({ where: { passId: sub.body.pass.id } });
  return { period, siteId: site.body.id as string, owner, admin, cyclist };
}

const refundLines = (reservationId: string) =>
  prisma.ledgerEntry.findMany({ where: { reservationId, account: 'refund' } });

describe('Lot A — argent', () => {
  beforeAll(async () => {
    await ensurePassPlans();
    await pinCommissionRate(0.15, 0);
  });
  beforeEach(() => {
    stripeState.enabled = false;
    stripe.refunds.create.mockReset().mockResolvedValue({ id: 're_1' });
    stripe.refunds.list.mockReset().mockResolvedValue({ data: [] });
    stripe.transfers.createReversal.mockReset().mockResolvedValue({ id: 'trr_1' });
    stripe.paymentIntents.retrieve.mockReset();
    stripe.paymentIntents.cancel.mockReset().mockResolvedValue({});
    stripe.invoicePayments.list.mockReset().mockResolvedValue({ data: [] });
  });

  describe('remboursements concurrents', () => {
    it('deux annulations simultanées ne remboursent qu’une fois', async () => {
      const b = await paidBooking(30);
      // Annulation tardive à 50 % de frais : deux remboursements de 50 % tiendraient dans le payé.
      // Lot F : ce sont les conditions figées sur la réservation qui comptent, pas celles du site.
      await prisma.reservation.update({
        where: { id: b.id },
        data: { paymentIntentId: `pi_race_${RUN}`, bookedCancellationCutoffHours: 48, bookedCancellationFeeRate: 0.5 },
      });
      stripeState.enabled = true;

      const [a, c] = await Promise.all([
        api().post(`/api/reservations/${b.id}/cancel`).set(auth(b.cyclist.token)),
        api().post(`/api/reservations/${b.id}/cancel`).set(auth(b.cyclist.token)),
      ]);
      expect([a.status, c.status].sort()).toEqual([200, 409]);
      expect(stripe.refunds.create).toHaveBeenCalledTimes(1);
      const total = Number((await prisma.reservation.findUniqueOrThrow({ where: { id: b.id } })).totalAmount);
      expect(stripe.refunds.create).toHaveBeenCalledWith(
        { payment_intent: `pi_race_${RUN}`, amount: Math.round(total * 50), metadata: { source: 'bikeconciergerie' } },
        { idempotencyKey: `refund_${b.id}_${Math.round(total * 100)}_${Math.round(total * 50)}` },
      );
      expect(await refundLines(b.id)).toHaveLength(1);
    });

    it('un double remboursement admin n’en émet qu’un', async () => {
      const b = await paidBooking();
      const [a, c] = await Promise.all(
        [1, 2].map(() => api().post(`/api/payments/${b.id}/refund`).set(auth(b.admin.token)).send({ reason: 'Geste commercial' })),
      );
      expect([a.status, c.status].sort()).toEqual([200, 409]);
      expect(await refundLines(b.id)).toHaveLength(1);
      const commission = await prisma.commission.findUniqueOrThrow({ where: { reservationId: b.id } });
      expect(commission.status).toBe('refunded');
    });

    it('un litige tranché deux fois en même temps ne rembourse qu’une fois', async () => {
      const b = await paidBooking();
      const d = await api().post('/api/disputes').set(auth(b.cyclist.token)).send({ reservation_id: b.id, reason: 'Vélo abîmé au dépôt' });
      expect(d.status).toBe(201);
      const [a, c] = await Promise.all(
        [1, 2].map(() => api().post(`/api/disputes/${d.body.id}/resolve`).set(auth(b.admin.token)).send({ refund_amount: 1 })),
      );
      expect([a.status, c.status].sort()).toEqual([200, 409]);
      expect(await refundLines(b.id)).toHaveLength(1);
    });

    it('avec Stripe, une réservation payée sans PaymentIntent n’est pas remboursée au seul grand-livre', async () => {
      const b = await paidBooking();
      stripeState.enabled = true;
      const res = await api().post(`/api/payments/${b.id}/refund`).set(auth(b.admin.token)).send({ reason: 'Geste commercial' });
      expect(res.status).toBe(409);
      expect(await refundLines(b.id)).toHaveLength(0);
    });
  });

  describe('période de pass', () => {
    it('ne s’annule, ni ne se rembourse, ni ne s’arbitre avec remboursement : 409, rien d’écrit', async () => {
      const p = await passPeriod();
      const id = p.period.id;
      expect((await api().post(`/api/reservations/${id}/cancel`).set(auth(p.cyclist.token))).status).toBe(409);
      expect(
        (await api().post(`/api/reservations/${id}/owner-cancel`).set(auth(p.owner.token)).send({ reason: 'Fermeture' })).status,
      ).toBe(409);
      expect((await api().post(`/api/payments/${id}/refund`).set(auth(p.admin.token)).send({ reason: 'Geste' })).status).toBe(409);
      const d = await api().post('/api/disputes').set(auth(p.cyclist.token)).send({ reservation_id: id, reason: 'Accès refusé au site' });
      expect(d.status).toBe(201);
      expect((await api().post(`/api/disputes/${d.body.id}/resolve`).set(auth(p.admin.token)).send({ refund_amount: 5 })).status).toBe(409);

      const after = await prisma.reservation.findUniqueOrThrow({ where: { id }, include: { commission: true } });
      expect(after).toMatchObject({ status: 'confirmed', paymentStatus: 'paid', cancelledBy: null });
      expect(after.commission?.status).toBe('pending');
      expect(await refundLines(id)).toHaveLength(0);
      expect(await prisma.hostPenalty.count({ where: { reservationId: id } })).toBe(0);
    });

    it('un remboursement fait dans Stripe sur la facture du pass est écrit sur la période', async () => {
      const p = await passPeriod();
      await prisma.reservation.update({ where: { id: p.period.id }, data: { stripeInvoiceId: `in_pass_1_${RUN}` } });
      stripeState.enabled = true;
      stripe.invoicePayments.list.mockResolvedValue({ data: [{ invoice: `in_pass_1_${RUN}` }] });
      stripe.refunds.list.mockResolvedValue({ data: [{ amount: 1000, status: 'succeeded', metadata: {} }] });

      expect(await syncExternalRefunds(`pi_invoice_1_${RUN}`)).toBe(10);
      expect(stripe.invoicePayments.list).toHaveBeenCalledWith({
        payment: { type: 'payment_intent', payment_intent: `pi_invoice_1_${RUN}` },
        limit: 1,
      });
      const after = await prisma.reservation.findUniqueOrThrow({ where: { id: p.period.id } });
      expect(after.paymentStatus).toBe('partially_refunded');
      expect(await refundLines(p.period.id)).toHaveLength(1);
      expect(await syncExternalRefunds(`pi_invoice_1_${RUN}`)).toBe(0); // rejouée : rien de plus
    });
  });

  describe('versement en cours', () => {
    it('un remboursement Stripe pendant un versement en cours est rejoué plus tard, sans rien écrire', async () => {
      const b = await paidBooking();
      await endServices(b.owner.userId);
      const run = await api().post('/api/payouts/run').set(auth(b.admin.token)).send({});
      const payout = run.body.payouts.find((x: { owner_id: string }) => x.owner_id === b.owner.userId);
      await prisma.payout.update({ where: { id: payout.id }, data: { status: 'processing' } });
      await prisma.reservation.update({ where: { id: b.id }, data: { paymentIntentId: `pi_proc_${RUN}` } });
      stripeState.enabled = true;
      stripe.refunds.list.mockResolvedValue({ data: [{ amount: 100, status: 'succeeded', metadata: {} }] });

      await expect(syncExternalRefunds(`pi_proc_${RUN}`)).rejects.toThrow(/payout_processing/);
      expect(await refundLines(b.id)).toHaveLength(0);

      await prisma.payout.update({ where: { id: payout.id }, data: { status: 'pending' } });
      expect(await syncExternalRefunds(`pi_proc_${RUN}`)).toBe(1);
    });
  });

  describe('réservation impayée', () => {
    async function pending() {
      stripeState.enabled = false;
      const { concierge } = await createApprovedConcierge(2);
      const cyclist = await signup('cyclist');
      const start = Date.now() + 72 * HOUR;
      const r = await api().post('/api/reservations').set(auth(cyclist.token)).send({
        concierge_id: concierge.id, start_date: new Date(start).toISOString(), end_date: new Date(start + 2 * HOUR).toISOString(),
      });
      await prisma.reservation.update({ where: { id: r.body.id }, data: { paymentIntentId: `pi_open_${RUN}` } });
      return { id: r.body.id as string, cyclist };
    }

    it('annuler annule d’abord le paiement Stripe ouvert', async () => {
      const r = await pending();
      stripeState.enabled = true;
      stripe.paymentIntents.retrieve.mockResolvedValue({ id: `pi_open_${RUN}`, status: 'requires_payment_method' });
      const res = await api().post(`/api/reservations/${r.id}/cancel`).set(auth(r.cyclist.token));
      expect(res.status).toBe(200);
      expect(stripe.paymentIntents.cancel).toHaveBeenCalledWith(`pi_open_${RUN}`);
      expect(res.body.status).toBe('cancelled');
    });

    it('refuse l’annulation pendant un paiement en cours (409), sans rien changer', async () => {
      const r = await pending();
      stripeState.enabled = true;
      stripe.paymentIntents.retrieve.mockResolvedValue({ id: `pi_open_${RUN}`, status: 'processing' });
      const res = await api().post(`/api/reservations/${r.id}/cancel`).set(auth(r.cyclist.token));
      expect(res.status).toBe(409);
      expect(stripe.paymentIntents.cancel).not.toHaveBeenCalled();
      expect((await prisma.reservation.findUniqueOrThrow({ where: { id: r.id } })).status).toBe('pending');
    });

    it('un paiement abouti sur une réservation annulée est rendu en entier, sans écriture', async () => {
      const r = await pending();
      await prisma.reservation.update({ where: { id: r.id }, data: { status: 'cancelled' } });
      stripeState.enabled = true;
      expect(await refundOrphanPayment({ id: `pi_open_${RUN}`, amount_received: 400 }, r.id)).toBe(true);
      expect(stripe.refunds.create).toHaveBeenCalledWith(
        { payment_intent: `pi_open_${RUN}`, amount: 400, metadata: { source: 'bikeconciergerie', kind: 'orphan' } },
        { idempotencyKey: `orphan_pi_open_${RUN}` },
      );
      expect(await prisma.ledgerEntry.count({ where: { reservationId: r.id } })).toBe(0);
    });

    it('ne rend jamais un paiement d’une réservation déjà réglée une fois', async () => {
      const b = await paidBooking();
      await prisma.reservation.update({ where: { id: b.id }, data: { status: 'cancelled' } });
      stripeState.enabled = true;
      expect(await refundOrphanPayment({ id: 'pi_x', amount_received: 400 }, b.id)).toBe(false);
      expect(stripe.refunds.create).not.toHaveBeenCalled();
    });

    it('le règlement ne ressuscite pas une réservation annulée entre-temps', async () => {
      const r = await pending();
      await prisma.reservation.update({ where: { id: r.id }, data: { status: 'cancelled' } });
      const res = await api().post(`/api/payments/${r.id}/confirm`).set(auth(r.cyclist.token));
      expect(res.status).toBe(409);
      expect(await prisma.commission.count({ where: { reservationId: r.id } })).toBe(0);
    });
  });

  describe('suppression d’une fiche', () => {
    const del = (token: string, id: string) => api().delete(`/api/concierges/${id}`).set(auth(token));

    it('refuse (409) tant qu’une réservation est à venir ou en cours', async () => {
      const b = await paidBooking();
      const res = await del(b.owner.token, b.concierge.id);
      expect(res.status).toBe(409);
      expect(await prisma.reservation.count({ where: { id: b.id } })).toBe(1);
    });

    it('refuse (409) tant qu’un pass est en cours sur le site', async () => {
      const p = await passPeriod();
      expect((await del(p.owner.token, p.siteId)).status).toBe(409);
    });

    it('ferme une fiche qui a un historique : réservations, commissions et pénalités restent, 410 ensuite', async () => {
      const b = await paidBooking();
      // L'hôte annule (pénalité due), puis supprime sa fiche.
      const cancel = await api().post(`/api/reservations/${b.id}/owner-cancel`).set(auth(b.owner.token)).send({ reason: 'Travaux' });
      expect(cancel.status).toBe(200);
      const penalties = await prisma.hostPenalty.count({ where: { ownerId: b.owner.userId } });
      expect(penalties).toBe(1);

      expect((await del(b.owner.token, b.concierge.id)).status).toBe(204);
      const site = await prisma.conciergeService.findUniqueOrThrow({ where: { id: b.concierge.id } });
      expect(site).toMatchObject({ name: 'Site fermé', address: '', images: [], isActive: false });
      expect(site.deletedAt).not.toBeNull();
      expect(await prisma.reservation.count({ where: { id: b.id } })).toBe(1);
      expect(await prisma.commission.count({ where: { reservationId: b.id } })).toBe(1);
      expect(await prisma.hostPenalty.count({ where: { ownerId: b.owner.userId } })).toBe(penalties);
      expect((await api().get(`/api/concierges/${b.concierge.id}`)).status).toBe(410);
      expect((await del(b.owner.token, b.concierge.id)).status).toBe(410);
    });

    it('supprime une fiche sans historique', async () => {
      const { concierge, owner } = await createApprovedConcierge(1);
      expect((await del(owner.token, concierge.id)).status).toBe(204);
      expect(await prisma.conciergeService.count({ where: { id: concierge.id } })).toBe(0);
    });

    it('la base refuse de supprimer un site qui a des réservations', async () => {
      const b = await paidBooking();
      await expect(prisma.conciergeService.delete({ where: { id: b.concierge.id } })).rejects.toThrow();
    });
  });
});
