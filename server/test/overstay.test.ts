import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

// Encaissement du dépassement (décisions juridiques §3.4) : somme à part, due au check-out,
// réglée par son propre paiement, vendue une seule fois. Stripe simulé pour la branche réelle.
const { intentsCreate, intentsRetrieve, intentsCancel, stripeState } = vi.hoisted(() => ({
  intentsCreate: vi.fn(),
  intentsRetrieve: vi.fn(),
  intentsCancel: vi.fn(),
  stripeState: { enabled: false },
}));
vi.mock('../src/stripe.js', async (original) => ({
  ...(await original<typeof import('../src/stripe.js')>()),
  getStripe: () =>
    stripeState.enabled
      ? {
          paymentIntents: { create: intentsCreate, retrieve: intentsRetrieve, cancel: intentsCancel },
          // Signature non vérifiée ici : le corps reçu est l'événement.
          webhooks: { constructEvent: (body: Buffer) => JSON.parse(body.toString()) },
        }
      : null,
}));

import { api, signup, auth, ADMIN_CODE, pinCommissionRate } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { sentEmails } from '../src/email.js';
import { overstayCharge, settleOverstay } from '../src/overstay.js';
import { ensurePassPlans } from '../src/passPlans.js';
import { env } from '../src/env.js';

const HOUR = 3_600_000;
const MIN = 60_000;

// Taux épinglé à 15 % ; site à 2 €/h et 15 €/jour.
async function site() {
  const admin = await signup('admin', { adminCode: ADMIN_CODE });
  const owner = await signup('owner');
  const c = await api()
    .post('/api/concierges')
    .set(auth(owner.token))
    .send({
      name: `Ovs-${Date.now()}`, address: '1 rue O', city: 'Lyon', postal_code: '69001',
      hourly_rate: 2, daily_rate: 15, capacity: 5,
    });
  await api().post(`/api/concierges/${c.body.id}/approve`).set(auth(admin.token));
  return { admin, owner, conciergeId: c.body.id as string };
}

/** Réservation payée de `hours` heures, vélo déposé, dont la fin remonte à `lateMs`. */
async function checkedIn(lateMs: number, hours = 2) {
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
  const id = r.body.id as string;
  await api().post(`/api/payments/${id}/confirm`).set(auth(cyclist.token));
  const code = await api().get(`/api/validation/reservation/${id}`).set(auth(cyclist.token));
  await api().post('/api/validation/check-in/pin').set(auth(s.owner.token)).send({ pin_code: code.body.pin_code });
  const end = Date.now() - lateMs;
  await prisma.reservation.update({
    where: { id },
    data: { startDate: new Date(end - hours * HOUR), endDate: new Date(end) },
  });
  return { ...s, cyclist, id, total: Number(r.body.total_amount) };
}

const checkOut = (token: string, id: string) =>
  api().post('/api/validation/check-out').set(auth(token)).send({ reservation_id: id });
const confirm = (token: string, id: string) =>
  api().post(`/api/payments/${id}/overstay/confirm`).set(auth(token));
const waive = (token: string, id: string, reason = 'Retard dû à notre fermeture exceptionnelle') =>
  api().post(`/api/reservations/${id}/overstay/waive`).set(auth(token)).send({ reason });
const ledgerCount = (id: string) => prisma.ledgerEntry.count({ where: { reservationId: id } });

/** Vélo sorti 2 h 30 après la fin : 3 heures entamées à 2 € = 6 € dus. */
async function due() {
  const b = await checkedIn(2.5 * HOUR);
  const res = await checkOut(b.owner.token, b.id);
  expect(res.body).toEqual({ success: true, surcharge: 6, overstay_hours: 3, billable: true });
  return b;
}

beforeAll(async () => {
  await pinCommissionRate(0.15, 0);
});
beforeEach(() => {
  stripeState.enabled = false;
  intentsCreate.mockReset().mockResolvedValue({ id: 'pi_ovs', client_secret: 'secret_ovs' });
  intentsRetrieve.mockReset();
  intentsCancel.mockReset().mockResolvedValue({});
});

describe('barème du dépassement', () => {
  const end = new Date('2026-06-01T12:00:00Z');
  const short = { startDate: new Date(end.getTime() - 2 * HOUR), endDate: end };
  const long = { startDate: new Date(end.getTime() - 72 * HOUR), endDate: end };
  const rates = { hourly: 2, daily: 15 };
  const at = (ms: number) => new Date(end.getTime() + ms);

  it('ne facture rien pendant les 15 minutes de tolérance', () => {
    expect(overstayCharge(short, at(-HOUR), rates)).toEqual({ hours: 0, amount: 0 });
    expect(overstayCharge(short, at(15 * MIN), rates)).toEqual({ hours: 0, amount: 0 });
  });

  it('facture ensuite chaque heure entamée depuis l’heure de fin', () => {
    expect(overstayCharge(short, at(16 * MIN), rates)).toEqual({ hours: 1, amount: 2 });
    expect(overstayCharge(short, at(HOUR), rates)).toEqual({ hours: 1, amount: 2 });
    expect(overstayCharge(short, at(HOUR + MIN), rates)).toEqual({ hours: 2, amount: 4 });
  });

  it('plafonne à un jour, ou à sept jours pour un séjour de plus de 24 h', () => {
    expect(overstayCharge(short, at(40 * HOUR), rates)).toEqual({ hours: 40, amount: 15 });
    expect(overstayCharge(long, at(40 * HOUR), rates)).toEqual({ hours: 40, amount: 80 });
    expect(overstayCharge(long, at(500 * HOUR), rates)).toEqual({ hours: 500, amount: 105 });
  });
});

describe('check-out avec dépassement', () => {
  it('rend le vélo et laisse une somme due, sans toucher au montant payé ni au grand-livre', async () => {
    const b = await checkedIn(2.5 * HOUR);
    const before = await ledgerCount(b.id);
    sentEmails.length = 0;
    const res = await checkOut(b.owner.token, b.id);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, surcharge: 6, overstay_hours: 3, billable: true });

    const after = await api().get(`/api/reservations/${b.id}`).set(auth(b.cyclist.token));
    expect(after.body).toMatchObject({
      status: 'completed', payment_status: 'paid', total_amount: b.total,
      overstay_amount: 6, overstay_hours: 3, overstay_status: 'pending',
    });
    expect(await ledgerCount(b.id)).toBe(before);
    expect(await prisma.commission.count({ where: { overstayReservationId: b.id } })).toBe(0);
    expect(sentEmails.some((e) => e.subject.startsWith('Dépassement à régler'))).toBe(true);
    // Pas de reçu tant que rien n'est payé.
    expect((await api().get(`/api/payments/${b.id}/overstay/receipt`).set(auth(b.cyclist.token))).status).toBe(400);
  });

  it('ne doit rien dans la tolérance', async () => {
    const b = await checkedIn(10 * MIN);
    const res = await checkOut(b.owner.token, b.id);
    expect(res.body).toEqual({ success: true, surcharge: 0, overstay_hours: 0, billable: false });
    const r = await prisma.reservation.findUniqueOrThrow({ where: { id: b.id } });
    expect([r.overstayAmount, r.overstayHours, r.overstayStatus]).toEqual([null, null, null]);
    expect((await confirm(b.cyclist.token, b.id)).status).toBe(409);
  });

  it('ne facture jamais une période de pass', async () => {
    const b = await checkedIn(5 * HOUR);
    // La CI ne joue pas le seed : les formules de référence sont créées ici (rejouable).
    await ensurePassPlans();
    const plan = await prisma.passPlan.findFirstOrThrow();
    const pass = await prisma.pass.create({
      data: { userId: b.cyclist.userId, planId: plan.id, conciergeId: b.conciergeId, status: 'active', autoRenew: true },
    });
    await prisma.reservation.update({ where: { id: b.id }, data: { passId: pass.id } });
    const res = await checkOut(b.owner.token, b.id);
    expect(res.body).toEqual({ success: true, surcharge: 0, overstay_hours: 0, billable: false });
    await prisma.reservation.update({ where: { id: b.id }, data: { passId: null } });
    await prisma.pass.delete({ where: { id: pass.id } });
  });
});

describe('paiement du dépassement', () => {
  it('écrit une vente séparée : commission, grand-livre équilibré, reçu distinct', async () => {
    const b = await due();
    const intent = await api().post(`/api/payments/${b.id}/overstay/intent`).set(auth(b.cyclist.token));
    expect(intent.body).toEqual({ mock: true });

    sentEmails.length = 0;
    const paid = await confirm(b.cyclist.token, b.id);
    expect(paid.status).toBe(200);
    expect(paid.body).toMatchObject({ overstay_status: 'paid', total_amount: b.total, payment_status: 'paid' });
    expect(paid.body.overstay_paid_at).toBeTruthy();

    const c = await prisma.commission.findUniqueOrThrow({ where: { overstayReservationId: b.id } });
    expect(c.reservationId).toBeNull();
    expect([Number(c.platformAmount), Number(c.ownerPayoutAmount)]).toEqual([0.9, 5.1]);
    // La commission de la réservation n'a pas bougé.
    const booking = await prisma.commission.findUniqueOrThrow({ where: { reservationId: b.id } });
    expect(Number(booking.platformAmount) + Number(booking.ownerPayoutAmount)).toBeCloseTo(b.total, 5);

    const entries = await prisma.ledgerEntry.findMany({ where: { reservationId: b.id, reference: { startsWith: 'OVS-' } } });
    const sum = (account: string) => entries.filter((e) => e.account === account).reduce((s, e) => s + Number(e.amount), 0);
    expect([sum('gmv'), sum('platform_commission'), sum('owner_payable')]).toEqual([6, 0.9, 5.1]);
    const ledger = await api().get('/api/admin/ledger').query({ limit: 1 }).set(auth(b.admin.token));
    expect(ledger.body.reconciled).toBe(true);

    const receipt = await api().get(`/api/payments/${b.id}/overstay/receipt`).set(auth(b.cyclist.token));
    expect(receipt.status).toBe(200);
    expect(receipt.headers['content-type']).toContain('application/pdf');
    const mail = sentEmails.find((e) => e.subject === 'Votre reçu de dépassement BikeConciergerie');
    expect(mail?.attachments?.[0].filename).toBe(`recu-depassement-${b.id}.pdf`);
  });

  it('est rejouable : deux confirmations, et deux règlements simultanés, ne vendent qu’une fois', async () => {
    const b = await due();
    const [x, y] = await Promise.all([settleOverstay(b.id), settleOverstay(b.id)]);
    expect([x.overstayStatus, y.overstayStatus]).toEqual(['paid', 'paid']);
    expect((await confirm(b.cyclist.token, b.id)).status).toBe(200);
    expect(await prisma.commission.count({ where: { overstayReservationId: b.id } })).toBe(1);
    expect(await prisma.ledgerEntry.count({ where: { reservationId: b.id, reference: { startsWith: 'OVS-' } } })).toBe(3);
    expect((await api().post(`/api/payments/${b.id}/overstay/intent`).set(auth(b.cyclist.token))).status).toBe(409);
  });

  it('n’est payable que par le cycliste de la réservation', async () => {
    const b = await due();
    const other = await signup('cyclist');
    expect((await confirm(other.token, b.id)).status).toBe(403);
    expect((await api().post(`/api/payments/${b.id}/overstay/intent`).set(auth(other.token))).status).toBe(403);
    expect((await api().get(`/api/payments/${b.id}/overstay/receipt`).set(auth(other.token))).status).toBe(403);
  });

  it('rejoint le versement de l’hôte et ses listes de commissions', async () => {
    const b = await due();
    await confirm(b.cyclist.token, b.id);

    const list = await api().get('/api/commissions/mine').query({ limit: 100 }).set(auth(b.owner.token));
    const rows = list.body.commissions.filter((c: { reservation_id: string }) => c.reservation_id === b.id);
    expect(rows.map((c: { kind: string }) => c.kind).sort()).toEqual(['booking', 'overstay']);
    const bySite = await api().get('/api/commissions/mine').query({ concierge_id: b.conciergeId }).set(auth(b.owner.token));
    expect(bySite.body.total).toBe(2);
    const csv = await api().get('/api/commissions/export.csv').set(auth(b.owner.token));
    expect(csv.text).toContain('Dépassement');

    const run = await api().post('/api/payouts/run').set(auth(b.admin.token)).send({});
    const payout = run.body.payouts.find((p: { owner_id: string }) => p.owner_id === b.owner.userId);
    // Part hôte : 85 % de la réservation (4 €) + 85 % du dépassement (6 €).
    expect(payout).toMatchObject({ amount: 8.5, commission_count: 2 });
    expect((await api().post(`/api/payouts/${payout.id}/process`).set(auth(b.admin.token))).status).toBe(200);
    const c = await prisma.commission.findUniqueOrThrow({ where: { overstayReservationId: b.id } });
    expect(c.status).toBe('paid');
    const ledger = await api().get('/api/admin/ledger').query({ limit: 1 }).set(auth(b.admin.token));
    expect(ledger.body.reconciled).toBe(true);
  });
});

describe('abandon du dépassement', () => {
  it('par l’hôte : plus rien à régler, action tracée, cycliste prévenu', async () => {
    const b = await due();
    const stranger = await signup('owner');
    expect((await waive(stranger.token, b.id)).status).toBe(403);
    expect((await waive(b.cyclist.token, b.id)).status).toBe(403);
    expect((await api().post(`/api/reservations/${b.id}/overstay/waive`).set(auth(b.owner.token)).send({ reason: 'x' })).status).toBe(400);

    sentEmails.length = 0;
    const res = await waive(b.owner.token, b.id);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ overstay_status: 'waived', overstay_amount: 6 });
    expect(sentEmails.some((e) => e.subject.startsWith('Dépassement annulé'))).toBe(true);
    const log = await prisma.auditLog.findFirst({ where: { action: 'overstay.waive', targetId: b.id } });
    expect(log?.metadata).toMatchObject({ amount: 6, hours: 3, by_admin: false });

    expect((await confirm(b.cyclist.token, b.id)).status).toBe(409);
    expect((await waive(b.owner.token, b.id)).status).toBe(409);
    expect(await prisma.commission.count({ where: { overstayReservationId: b.id } })).toBe(0);
  });

  it('refuse d’abandonner un dépassement déjà réglé', async () => {
    const b = await due();
    await confirm(b.cyclist.token, b.id);
    const res = await waive(b.admin.token, b.id);
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('Ce dépassement est déjà réglé');
  });
});

describe('dépassement — Stripe', () => {
  it('crée son propre PaymentIntent, marqué `overstay`, et n’encaisse qu’un paiement abouti', async () => {
    const b = await due();
    stripeState.enabled = true;
    const intent = await api().post(`/api/payments/${b.id}/overstay/intent`).set(auth(b.cyclist.token));
    expect(intent.body).toMatchObject({ mock: false, client_secret: 'secret_ovs' });
    expect(intentsCreate).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 600, metadata: expect.objectContaining({ reservationId: b.id, kind: 'overstay' }) }),
      { idempotencyKey: `overstay_${b.id}_600` },
    );
    // Le paiement de la réservation n'est pas remplacé.
    const r = await prisma.reservation.findUniqueOrThrow({ where: { id: b.id } });
    expect(r.overstayPaymentIntentId).toBe('pi_ovs');
    expect(r.paymentIntentId).not.toBe('pi_ovs');

    intentsRetrieve.mockResolvedValue({ id: 'pi_ovs', status: 'requires_payment_method' });
    expect((await confirm(b.cyclist.token, b.id)).status).toBe(402);
    expect((await prisma.reservation.findUniqueOrThrow({ where: { id: b.id } })).overstayStatus).toBe('pending');

    intentsRetrieve.mockResolvedValue({ id: 'pi_ovs', status: 'succeeded' });
    const paid = await confirm(b.cyclist.token, b.id);
    stripeState.enabled = false;
    expect(paid.body).toMatchObject({ overstay_status: 'paid' });
  });

  it('annule le paiement ouvert avant l’abandon, et refuse si le paiement a abouti', async () => {
    const b = await due();
    await prisma.reservation.update({ where: { id: b.id }, data: { overstayPaymentIntentId: 'pi_ovs' } });
    stripeState.enabled = true;

    intentsRetrieve.mockResolvedValue({ id: 'pi_ovs', status: 'succeeded' });
    expect((await waive(b.owner.token, b.id)).status).toBe(409);
    expect(intentsCancel).not.toHaveBeenCalled();

    intentsRetrieve.mockResolvedValue({ id: 'pi_ovs', status: 'requires_payment_method' });
    const res = await waive(b.owner.token, b.id);
    stripeState.enabled = false;
    expect(res.status).toBe(200);
    expect(intentsCancel).toHaveBeenCalledWith('pi_ovs');
  });

  it('le webhook encaisse le dépassement, pas la réservation, et se rejoue sans doublon', async () => {
    const b = await due();
    const before = await prisma.reservation.findUniqueOrThrow({ where: { id: b.id } });
    stripeState.enabled = true;
    const secret = env.stripeWebhookSecret;
    env.stripeWebhookSecret = 'whsec_test';
    const event = JSON.stringify({
      type: 'payment_intent.succeeded',
      data: { object: { id: 'pi_ovs', metadata: { reservationId: b.id, kind: 'overstay' } } },
    });
    const send = () =>
      api().post('/api/payments/webhook').set('Content-Type', 'application/json').set('stripe-signature', 'sig').send(event);
    const first = await send();
    const replay = await send();
    env.stripeWebhookSecret = secret;
    stripeState.enabled = false;

    expect([first.status, replay.status]).toEqual([200, 200]);
    const after = await prisma.reservation.findUniqueOrThrow({ where: { id: b.id } });
    expect(after.overstayStatus).toBe('paid');
    expect([after.status, after.paymentStatus]).toEqual([before.status, before.paymentStatus]);
    expect(await prisma.commission.count({ where: { overstayReservationId: b.id } })).toBe(1);
    expect(await prisma.commission.count({ where: { reservationId: b.id } })).toBe(1);
  });
});
