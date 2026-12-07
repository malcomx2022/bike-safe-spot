import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

// Suite de l'encaissement du dépassement : remboursement par un admin, remboursements et
// contestations faits dans Stripe sur son paiement, relances d'un dépassement impayé.
// Le dépassement est une vente à part : rien de ceci ne touche la réservation elle-même.
const { stripe, stripeState } = vi.hoisted(() => ({
  stripe: {
    paymentIntents: { create: vi.fn(), retrieve: vi.fn(), cancel: vi.fn() },
    refunds: { create: vi.fn(), list: vi.fn() },
    transfers: { createReversal: vi.fn(), listReversals: vi.fn(async () => ({ data: [] })) },
  },
  stripeState: { enabled: false },
}));
vi.mock('../src/stripe.js', async (original) => ({
  ...(await original<typeof import('../src/stripe.js')>()),
  getStripe: () => (stripeState.enabled ? stripe : null),
}));

import { api, signup, auth, ADMIN_CODE, pinCommissionRate } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { sentEmails } from '../src/email.js';
import { sendOverstayReminders } from '../src/overstay.js';
import { syncExternalRefunds, holdForChargeback, closeChargeback } from '../src/stripeSync.js';
import { APP_REFUND_METADATA, saleRefundWhere } from '../src/refunds.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Réservation de 2 h (4 €) sortie 2 h 30 en retard : 6 € de dépassement dus. */
async function due() {
  const admin = await signup('admin', { adminCode: ADMIN_CODE });
  const owner = await signup('owner');
  const name = `Rec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const c = await api()
    .post('/api/concierges')
    .set(auth(owner.token))
    .send({
      name, address: '1 rue R', city: 'Lyon', postal_code: '69001',
      hourly_rate: 2, daily_rate: 15, capacity: 5,
    });
  await api().post(`/api/concierges/${c.body.id}/approve`).set(auth(admin.token));
  const cyclist = await signup('cyclist');
  const startMs = Date.now() + 26 * HOUR;
  const r = await api()
    .post('/api/reservations')
    .set(auth(cyclist.token))
    .send({
      concierge_id: c.body.id,
      start_date: new Date(startMs).toISOString(),
      end_date: new Date(startMs + 2 * HOUR).toISOString(),
    });
  const id = r.body.id as string;
  await api().post(`/api/payments/${id}/confirm`).set(auth(cyclist.token));
  const code = await api().get(`/api/validation/reservation/${id}`).set(auth(cyclist.token));
  await api().post('/api/validation/check-in/pin').set(auth(owner.token)).send({ pin_code: code.body.pin_code });
  const end = Date.now() - 2.5 * HOUR;
  await prisma.reservation.update({ where: { id }, data: { startDate: new Date(end - 2 * HOUR), endDate: new Date(end) } });
  const out = await api().post('/api/validation/check-out').set(auth(owner.token)).send({ reservation_id: id });
  expect(out.body).toMatchObject({ surcharge: 6, billable: true });
  return { admin, owner, cyclist, id, name, conciergeId: c.body.id as string };
}

/** Dépassement réglé (mode mock), PaymentIntent `pi_ovs_<id>` rattaché pour Stripe. */
async function paid() {
  const b = await due();
  await api().post(`/api/payments/${b.id}/overstay/confirm`).set(auth(b.cyclist.token));
  await prisma.reservation.update({ where: { id: b.id }, data: { overstayPaymentIntentId: `pi_ovs_${b.id}` } });
  return b;
}

const refundOverstay = (token: string, id: string, body: Record<string, unknown> = { reason: 'Horaire mal saisi par l’hôte' }) =>
  api().post(`/api/payments/${id}/overstay/refund`).set(auth(token)).send(body);
const refunded = async (id: string, sale: 'booking' | 'overstay') =>
  Number((await prisma.ledgerEntry.aggregate({ where: saleRefundWhere(id, sale), _sum: { amount: true } }))._sum.amount ?? 0);
const reconciled = async (adminToken: string) =>
  (await api().get('/api/admin/ledger').query({ limit: 1 }).set(auth(adminToken))).body.reconciled as boolean;
const overstayCommission = (id: string) => prisma.commission.findUniqueOrThrow({ where: { overstayReservationId: id } });

beforeAll(async () => {
  await pinCommissionRate(0.15, 0);
});
beforeEach(() => {
  stripeState.enabled = false;
  stripe.refunds.create.mockReset().mockResolvedValue({ id: 're_ovs' });
  stripe.refunds.list.mockReset();
  stripe.transfers.createReversal.mockReset().mockResolvedValue({ id: 'trr_ovs' });
});

describe('remboursement d’un dépassement par un admin', () => {
  it('rembourse en partie puis le reste, sans toucher à la réservation', async () => {
    const b = await paid();
    const before = await prisma.reservation.findUniqueOrThrow({ where: { id: b.id } });

    const part = await refundOverstay(b.admin.token, b.id, { amount: 2, reason: 'Geste commercial' });
    expect(part.status).toBe(200);
    expect(part.body).toMatchObject({ overstay_status: 'partially_refunded', refund_amount: 2 });
    let c = await overstayCommission(b.id);
    expect([Number(c.platformAmount), Number(c.ownerPayoutAmount)]).toEqual([0.6, 3.4]);
    // Le reçu du dépassement reste disponible ; celui de la réservation n'est pas touché.
    expect((await api().get(`/api/payments/${b.id}/overstay/receipt`).set(auth(b.cyclist.token))).status).toBe(200);
    expect(await refunded(b.id, 'booking')).toBe(0);

    const rest = await refundOverstay(b.admin.token, b.id);
    expect(rest.body).toMatchObject({ overstay_status: 'refunded', refund_amount: 4 });
    c = await overstayCommission(b.id);
    expect(c.status).toBe('refunded');
    expect(await refunded(b.id, 'overstay')).toBe(6);
    expect(await refunded(b.id, 'booking')).toBe(0);

    const after = await prisma.reservation.findUniqueOrThrow({ where: { id: b.id } });
    expect([after.status, after.paymentStatus, Number(after.totalAmount)]).toEqual([
      before.status, before.paymentStatus, Number(before.totalAmount),
    ]);
    const booking = await prisma.commission.findUniqueOrThrow({ where: { reservationId: b.id } });
    expect(booking.status).toBe('pending');
    expect(await reconciled(b.admin.token)).toBe(true);

    expect((await refundOverstay(b.admin.token, b.id)).status).toBe(409);
    expect((await api().get(`/api/payments/${b.id}/overstay/receipt`).set(auth(b.cyclist.token))).status).toBe(400);
    const log = await prisma.auditLog.findMany({ where: { action: 'overstay.refund', targetId: b.id } });
    expect(log.map((l) => (l.metadata as { amount: number }).amount).sort()).toEqual([2, 4]);
    expect(sentEmails.some((e) => e.subject.startsWith('Dépassement remboursé'))).toBe(true);
  });

  it('refuse un montant hors de ce qui reste acquis, un dépassement impayé, un non-admin', async () => {
    const b = await due();
    expect((await refundOverstay(b.admin.token, b.id)).status).toBe(409); // pas encore payé
    await api().post(`/api/payments/${b.id}/overstay/confirm`).set(auth(b.cyclist.token));
    expect((await refundOverstay(b.admin.token, b.id, { amount: 7, reason: 'Trop' })).status).toBe(400);
    expect((await refundOverstay(b.admin.token, b.id, { reason: '' })).status).toBe(400);
    expect((await refundOverstay(b.owner.token, b.id)).status).toBe(403);
    expect((await refundOverstay(b.cyclist.token, b.id)).status).toBe(403);
  });

  it('reprend la part hôte déjà versée, puis rembourse sur le paiement du dépassement', async () => {
    const b = await paid();
    const run = await api().post('/api/payouts/run').set(auth(b.admin.token)).send({});
    const payout = run.body.payouts.find((p: { owner_id: string }) => p.owner_id === b.owner.userId);
    await api().post(`/api/payouts/${payout.id}/process`).set(auth(b.admin.token));
    await prisma.payout.update({ where: { id: payout.id }, data: { stripeTransferId: 'tr_host' } });
    expect((await overstayCommission(b.id)).status).toBe('paid');

    stripeState.enabled = true;
    const res = await refundOverstay(b.admin.token, b.id);
    stripeState.enabled = false;
    expect(res.status).toBe(200);
    expect(stripe.transfers.createReversal).toHaveBeenCalledWith('tr_host', expect.objectContaining({ amount: 510 }), expect.anything());
    expect(stripe.refunds.create).toHaveBeenCalledWith(
      { payment_intent: `pi_ovs_${b.id}`, amount: 600, metadata: APP_REFUND_METADATA },
      { idempotencyKey: `overstay_refund_${b.id}_600_600` },
    );
    expect(stripe.transfers.createReversal.mock.invocationCallOrder[0]).toBeLessThan(stripe.refunds.create.mock.invocationCallOrder[0]);
    expect(await reconciled(b.admin.token)).toBe(true);
  });

  it('n’écrit rien si Stripe refuse le remboursement', async () => {
    const b = await paid();
    stripeState.enabled = true;
    stripe.refunds.create.mockRejectedValue(new Error('card_declined'));
    const res = await refundOverstay(b.admin.token, b.id);
    stripeState.enabled = false;
    expect(res.status).toBe(502);
    expect((await prisma.reservation.findUniqueOrThrow({ where: { id: b.id } })).overstayStatus).toBe('paid');
    expect(await refunded(b.id, 'overstay')).toBe(0);
  });
});

describe('Stripe, hors application, sur le paiement d’un dépassement', () => {
  it('écrit un remboursement fait dans le tableau de bord, une seule fois', async () => {
    const b = await paid();
    stripeState.enabled = true;
    stripe.refunds.list.mockResolvedValue({ data: [{ amount: 600, status: 'succeeded', metadata: {} }] });
    expect(await syncExternalRefunds(`pi_ovs_${b.id}`)).toBe(6);
    expect(await syncExternalRefunds(`pi_ovs_${b.id}`)).toBe(0); // webhook rejoué
    stripeState.enabled = false;

    const r = await prisma.reservation.findUniqueOrThrow({ where: { id: b.id } });
    expect([r.overstayStatus, r.paymentStatus, r.status]).toEqual(['refunded', 'paid', 'completed']);
    const lines = await prisma.ledgerEntry.findMany({ where: { reservationId: b.id, account: 'refund' } });
    expect(lines.map((l) => l.reference)).toEqual([`OVS-STRIPE-pi_ovs_${b.id}`]);
    expect(await refunded(b.id, 'booking')).toBe(0);
    expect(await reconciled(b.admin.token)).toBe(true);
  });

  it('gèle la commission du dépassement contesté, puis écrit la perte', async () => {
    const b = await paid();
    const dispute = { id: `dp_${b.id.slice(0, 8)}`, payment_intent: `pi_ovs_${b.id}`, amount: 600, status: 'needs_response' };
    await holdForChargeback(dispute);
    expect((await overstayCommission(b.id)).status).toBe('on_hold');
    expect((await prisma.commission.findUniqueOrThrow({ where: { reservationId: b.id } })).status).toBe('pending');

    await closeChargeback({ ...dispute, status: 'lost' });
    await closeChargeback({ ...dispute, status: 'lost' }); // rejoué
    const r = await prisma.reservation.findUniqueOrThrow({ where: { id: b.id } });
    expect([r.overstayStatus, r.paymentStatus]).toEqual(['refunded', 'paid']);
    expect(await refunded(b.id, 'overstay')).toBe(6);
    expect(await reconciled(b.admin.token)).toBe(true);
  });
});

describe('relances d’un dépassement impayé', () => {
  it('relance à 3 jours puis met en demeure à 10 jours, une seule fois chacune, et s’arrête', async () => {
    const b = await due();
    const at = (days: number) => new Date(Date.now() + days * DAY);
    const subjects = () =>
      sentEmails.filter((e) => e.subject.includes('dépassement à régler') && e.subject.includes(b.name)).map((e) => e.subject);

    sentEmails.length = 0;
    await sendOverstayReminders(at(2));
    expect(subjects()).toEqual([]);

    await sendOverstayReminders(at(3.1));
    await sendOverstayReminders(at(3.2)); // passage suivant : rien de plus
    expect(subjects()).toHaveLength(1);
    expect(subjects()[0]).toMatch(/^Rappel/);

    await Promise.all([sendOverstayReminders(at(10.1)), sendOverstayReminders(at(10.1))]);
    expect(subjects()).toHaveLength(2);
    expect(subjects()[1]).toMatch(/^Mise en demeure/);

    await sendOverstayReminders(at(40));
    expect(subjects()).toHaveLength(2);
    const r = await prisma.reservation.findUniqueOrThrow({ where: { id: b.id } });
    expect([r.overstayReminders, r.overstayStatus]).toEqual([2, 'pending']);
  });

  it('ne relance ni un dépassement réglé, ni un dépassement abandonné', async () => {
    const settled = await paid();
    const waived = await due();
    await api()
      .post(`/api/reservations/${waived.id}/overstay/waive`)
      .set(auth(waived.owner.token))
      .send({ reason: 'Geste commercial' });
    sentEmails.length = 0;
    await sendOverstayReminders(new Date(Date.now() + 40 * DAY));
    const reservations = await prisma.reservation.findMany({ where: { id: { in: [settled.id, waived.id] } } });
    expect(reservations.map((r) => r.overstayReminders)).toEqual([0, 0]);
    expect(sentEmails.some((e) => e.subject.includes(settled.name) || e.subject.includes(waived.name))).toBe(false);
  });

  it('liste les dépassements impayés pour l’admin, avec leurs relances', async () => {
    const b = await due();
    await sendOverstayReminders(new Date(Date.now() + 4 * DAY));
    const res = await api().get('/api/admin/overstays').query({ status: 'pending', limit: 200 }).set(auth(b.admin.token));
    expect(res.status).toBe(200);
    const row = res.body.overstays.find((r: { id: string }) => r.id === b.id);
    expect(row).toMatchObject({ overstay_amount: 6, overstay_status: 'pending', overstay_reminders: 1 });
    expect(row.overstay_due_at).toBeTruthy();
    expect(res.body.count).toBeGreaterThanOrEqual(1);
    expect((await api().get('/api/admin/overstays').set(auth(b.owner.token))).status).toBe(403);
    expect((await api().get('/api/admin/overstays').query({ status: 'nope' }).set(auth(b.admin.token))).status).toBe(400);
  });
});
