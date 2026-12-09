import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

// Lot AM (D4) — rétractation des pass, bouton de rétractation, rappel L215-1. Mode mock par
// défaut ; un SDK Stripe simulé pour la branche Stripe (arrêt de l'abonnement, remboursement
// de la facture d'une période).
const { stripeState, stub } = vi.hoisted(() => ({
  stripeState: { enabled: false },
  stub: {
    subscriptions: { retrieve: vi.fn(), cancel: vi.fn() },
    invoicePayments: { list: vi.fn() },
    refunds: { create: vi.fn() },
  },
}));
vi.mock('../src/stripe.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/stripe.js')>();
  return { ...real, getStripe: () => (stripeState.enabled ? stub : null) };
});

import { api, signup, auth, ADMIN_CODE, pinCommissionRate, type Account } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { ensurePassPlans } from '../src/passPlans.js';
import { recordPassPeriod } from '../src/passes.js';
import { sendPassRenewalNotices, withdrawalSplit } from '../src/passWithdrawal.js';
import { sentEmails, failingEmailRecipients } from '../src/email.js';
import { APP_REFUND_METADATA } from '../src/refunds.js';

const DAY = 86_400_000;

async function site(monthlyRate = 24.9) {
  stripeState.enabled = false;
  const admin = await signup('admin', { adminCode: ADMIN_CODE });
  const owner = await signup('owner');
  const c = await api().post('/api/concierges').set(auth(owner.token)).send({
    name: `Retractation-${Date.now()}`, address: '3 rue du Pass', city: 'Lyon', postal_code: '69001',
    hourly_rate: 2, daily_rate: 6, monthly_rate: monthlyRate, capacity: 5,
  });
  await api().post(`/api/concierges/${c.body.id}/approve`).set(auth(admin.token));
  return c.body.id as string;
}

async function subscribed(plan: 'monthly' | 'yearly' = 'monthly') {
  const siteId = await site();
  const cyclist = await signup('cyclist');
  const res = await api().post('/api/passes').set(auth(cyclist.token)).send({ plan_code: plan, concierge_id: siteId, immediate_start: true });
  expect(res.status).toBe(201);
  return { siteId, cyclist, passId: res.body.pass.id as string, pass: res.body.pass };
}

/** Recule la période payée (et la souscription) de `days` jours : la part écoulée devient connue. */
async function ageBy(passId: string, days: number, createdDays = days) {
  const period = await prisma.reservation.findFirstOrThrow({ where: { passId } });
  await prisma.reservation.update({
    where: { id: period.id },
    data: { startDate: new Date(period.startDate.getTime() - days * DAY), endDate: new Date(period.endDate.getTime() - days * DAY) },
  });
  const pass = await prisma.pass.findUniqueOrThrow({ where: { id: passId } });
  await prisma.pass.update({
    where: { id: passId },
    data: {
      createdAt: new Date(pass.createdAt.getTime() - createdDays * DAY),
      startsAt: pass.startsAt && new Date(pass.startsAt.getTime() - days * DAY),
      endsAt: pass.endsAt && new Date(pass.endsAt.getTime() - days * DAY),
    },
  });
  return period.id;
}

const withdraw = (cyclist: Account, passId: string) => api().post(`/api/passes/${passId}/withdraw`).set(auth(cyclist.token));

describe('lot AM — rétractation des pass (D4)', () => {
  beforeAll(async () => {
    await ensurePassPlans();
    await pinCommissionRate(0.15, 0);
  });
  beforeEach(() => {
    stripeState.enabled = false;
    stub.subscriptions.retrieve.mockReset().mockResolvedValue({ status: 'active' });
    stub.subscriptions.cancel.mockReset().mockResolvedValue({ status: 'canceled' });
    stub.invoicePayments.list.mockReset().mockResolvedValue({ data: [{ payment: { payment_intent: 'pi_pass_period' } }] });
    stub.refunds.create.mockReset().mockResolvedValue({ id: 're_withdraw' });
  });

  it('exige la demande de démarrage immédiat, horodatée, et annonce le délai de 14 jours', async () => {
    const siteId = await site();
    const cyclist = await signup('cyclist');
    const refused = await api().post('/api/passes').set(auth(cyclist.token)).send({ plan_code: 'monthly', concierge_id: siteId });
    expect(refused.status).toBe(400);
    expect(refused.body.error).toMatch(/démarrage immédiat/);
    const unchecked = await api()
      .post('/api/passes')
      .set(auth(cyclist.token))
      .send({ plan_code: 'monthly', concierge_id: siteId, immediate_start: false });
    expect(unchecked.status).toBe(400);
    expect(await prisma.pass.count({ where: { userId: cyclist.userId } })).toBe(0);

    const ok = await api().post('/api/passes').set(auth(cyclist.token)).send({ plan_code: 'monthly', concierge_id: siteId, immediate_start: true });
    expect(ok.status).toBe(201);
    const w = ok.body.pass.withdrawal;
    expect(w.immediate_start).toBe(true);
    expect(w.available).toBe('withdrawal');
    expect(w.withdrawn_at).toBeNull();
    expect(Date.parse(w.ends_at) - Date.parse(ok.body.pass.created_at)).toBe(14 * DAY);
    const row = await prisma.pass.findUniqueOrThrow({ where: { id: ok.body.pass.id } });
    expect(row.immediateStartRequestedAt).not.toBeNull();
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'pass.subscribe', targetId: row.id } });
    expect((audit.metadata as Record<string, unknown>).immediate_start).toBe(true);
  });

  it('rétractation dans les 14 jours : pass arrêté, période remboursée moins les jours entamés', async () => {
    const { cyclist, passId, siteId } = await subscribed();
    // 2,5 jours écoulés ⇒ 3 jours entamés sur 30 : 2,49 € gardés, 22,41 € rendus.
    const periodId = await ageBy(passId, 2.5);
    sentEmails.length = 0;
    const res = await withdraw(cyclist, passId);
    expect(res.status).toBe(200);
    expect(res.body.kind).toBe('withdrawal');
    expect(res.body.refunded).toBe(22.41);
    expect(res.body.retained).toBe(2.49);
    expect(res.body.pass.status).toBe('cancelled');
    expect(res.body.pass.auto_renew).toBe(false);
    expect(res.body.pass.withdrawal.withdrawn_at).not.toBeNull();
    expect(res.body.pass.withdrawal.available).toBeNull();

    const period = await prisma.reservation.findUniqueOrThrow({ where: { id: periodId }, include: { commission: true } });
    expect(period.paymentStatus).toBe('partially_refunded');
    expect(period.status).toBe('completed');
    expect(period.endDate.getTime()).toBeLessThanOrEqual(Date.now());
    const c = period.commission!;
    expect(Number(c.platformAmount) + Number(c.ownerPayoutAmount)).toBeCloseTo(2.49, 5);
    const refund = await prisma.ledgerEntry.aggregate({ where: { reservationId: periodId, account: 'refund' }, _sum: { amount: true } });
    expect(Number(refund._sum.amount)).toBeCloseTo(22.41, 5);
    // La période s'arrête : la place est libérée.
    const avail = await api().get(`/api/concierges/${siteId}/availability`).query({ start: new Date(Date.now() + DAY).toISOString(), end: new Date(Date.now() + 2 * DAY).toISOString() });
    expect(avail.body.available).toBe(5);

    const mail = sentEmails.find((m) => m.to === cyclist.email);
    expect(mail?.subject).toMatch(/rétractation/i);
    expect(mail?.html).toMatch(/22,41/);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'pass.withdraw', targetId: passId } });
    expect(audit.metadata).toMatchObject({ kind: 'withdrawal', refunded: 22.41, retained: 2.49, retry: false });

    // Nouvel essai : rien de plus n'est rendu, aucun second email.
    sentEmails.length = 0;
    const again = await withdraw(cyclist, passId);
    expect(again.status).toBe(200);
    expect(again.body.refunded).toBe(0);
    expect(sentEmails.filter((m) => m.to === cyclist.email)).toHaveLength(0);
    const after = await prisma.ledgerEntry.aggregate({ where: { reservationId: periodId, account: 'refund' }, _sum: { amount: true } });
    expect(Number(after._sum.amount)).toBeCloseTo(22.41, 5);
  });

  it('sans demande de démarrage immédiat (pass antérieur), la rétractation rend tout (L221-25 al. 3)', async () => {
    const { cyclist, passId } = await subscribed();
    const periodId = await ageBy(passId, 5);
    await prisma.pass.update({ where: { id: passId }, data: { immediateStartRequestedAt: null } });
    const res = await withdraw(cyclist, passId);
    expect(res.status).toBe(200);
    expect(res.body.refunded).toBe(24.9);
    expect(res.body.retained).toBe(0);
    const period = await prisma.reservation.findUniqueOrThrow({ where: { id: periodId } });
    expect(period.paymentStatus).toBe('refunded');
    expect(period.status).toBe('cancelled');
  });

  it('après 14 jours : 409, la résiliation en fin de période reste offerte ; un autre compte reçoit 404', async () => {
    const { cyclist, passId } = await subscribed();
    await ageBy(passId, 0, 15);
    const late = await withdraw(cyclist, passId);
    expect(late.status).toBe(409);
    expect(late.body.error).toMatch(/délai de rétractation/);
    const mine = await api().get('/api/passes/mine').set(auth(cyclist.token));
    expect(mine.body[0].withdrawal.available).toBeNull();
    const other = await signup('cyclist');
    expect((await withdraw(other, passId)).status).toBe(404);
    expect((await api().post(`/api/passes/${passId}/cancel`).set(auth(cyclist.token))).status).toBe(200);
  });

  it('avec Stripe : abonnement arrêté, facture de la période remboursée (marque de l’application), clé stable', async () => {
    const { cyclist, passId } = await subscribed();
    await ageBy(passId, 2.5);
    await prisma.pass.update({ where: { id: passId }, data: { stripeSubscriptionId: `sub_${passId.slice(0, 8)}` } });
    stripeState.enabled = true;

    // Stripe refuse d'arrêter l'abonnement : demande enregistrée, rien de remboursé, 502.
    stub.subscriptions.cancel.mockRejectedValueOnce(new Error('stripe down'));
    const failed = await withdraw(cyclist, passId);
    expect(failed.status).toBe(502);
    expect(stub.refunds.create).not.toHaveBeenCalled();
    const half = await prisma.pass.findUniqueOrThrow({ where: { id: passId } });
    expect(half.withdrawnAt).not.toBeNull();
    expect(half.status).toBe('active');
    const listed = await api().get('/api/passes/mine').set(auth(cyclist.token));
    expect(listed.body[0].withdrawal.available).toBe('withdrawal');

    const res = await withdraw(cyclist, passId);
    expect(res.status).toBe(200);
    expect(stub.subscriptions.cancel).toHaveBeenCalledWith(`sub_${passId.slice(0, 8)}`);
    expect(stub.refunds.create).toHaveBeenCalledTimes(1);
    const [params, opts] = stub.refunds.create.mock.calls[0];
    expect(params).toMatchObject({ payment_intent: 'pi_pass_period', amount: 2241, metadata: APP_REFUND_METADATA });
    expect(opts.idempotencyKey).toMatch(/^withdraw_/);
    expect(res.body.refunded).toBe(22.41);
    const period = await prisma.reservation.findFirstOrThrow({ where: { passId } });
    const ref = await prisma.ledgerEntry.findFirstOrThrow({ where: { reservationId: period.id, entryType: 'refund' } });
    expect(ref.reference).toMatch(/re_withdraw/);
  });

  it('les autres voies de remboursement restent fermées aux périodes de pass', async () => {
    const { passId } = await subscribed();
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    const period = await prisma.reservation.findFirstOrThrow({ where: { passId } });
    const res = await api().post(`/api/payments/${period.id}/refund`).set(auth(admin.token)).send({ amount: 5, reason: 'geste' });
    expect(res.status).toBe(409);
  });

  it('pass annuel reconduit sans rappel : résiliation à tout moment, au prorata (L215-1)', async () => {
    const { cyclist, passId } = await subscribed('yearly');
    const first = await prisma.pass.findUniqueOrThrow({ where: { id: passId } });
    // Reconduction sans rappel parti : la faculté s'ouvre.
    const start = first.endsAt!;
    await recordPassPeriod({ passId, invoiceId: `inv_renew_${passId}`, amount: 249, periodStart: start, periodEnd: new Date(start.getTime() + 365 * DAY) });
    const renewed = await prisma.pass.findUniqueOrThrow({ where: { id: passId } });
    expect(renewed.freeTerminationSince?.getTime()).toBe(start.getTime());

    // Un an plus tard, hors délai de rétractation : la résiliation immédiate est offerte. La
    // première période est passée, la reconduction a commencé il y a 36,5 jours.
    await prisma.pass.update({ where: { id: passId }, data: { createdAt: new Date(Date.now() - 400 * DAY) } });
    await prisma.reservation.updateMany({
      where: { passId, stripeInvoiceId: { not: `inv_renew_${passId}` } },
      data: { startDate: new Date(Date.now() - 401.5 * DAY), endDate: new Date(Date.now() - 36.5 * DAY) },
    });
    const renewal = await prisma.reservation.findFirstOrThrow({ where: { stripeInvoiceId: `inv_renew_${passId}` } });
    await prisma.reservation.update({
      where: { id: renewal.id },
      data: { startDate: new Date(Date.now() - 36.5 * DAY), endDate: new Date(Date.now() + 328.5 * DAY) },
    });
    const mine = await api().get('/api/passes/mine').set(auth(cyclist.token));
    expect(mine.body[0].withdrawal.available).toBe('termination');
    const res = await withdraw(cyclist, passId);
    expect(res.status).toBe(200);
    expect(res.body.kind).toBe('termination');
    // 37 jours entamés sur 365 de 249 € = 25,24 € gardés.
    expect(res.body.retained).toBe(25.24);
    expect(res.body.refunded).toBe(223.76);
  });

  it('une reconduction précédée du rappel ne l’ouvre pas', async () => {
    const { passId } = await subscribed('yearly');
    const first = await prisma.pass.findUniqueOrThrow({ where: { id: passId } });
    await prisma.pass.update({ where: { id: passId }, data: { renewalNoticeFor: first.endsAt } });
    await recordPassPeriod({ passId, invoiceId: `inv_noticed_${passId}`, amount: 249, periodStart: first.endsAt!, periodEnd: new Date(first.endsAt!.getTime() + 365 * DAY) });
    expect((await prisma.pass.findUniqueOrThrow({ where: { id: passId } })).freeTerminationSince).toBeNull();
  });

  it('rappel de reconduction : pass annuel entre 75 et 31 jours du terme, une fois, posé si l’email part', async () => {
    const due = await subscribed('yearly');
    const tooLate = await subscribed('yearly');
    const monthly = await subscribed('monthly');
    await prisma.pass.update({ where: { id: due.passId }, data: { endsAt: new Date(Date.now() + 60 * DAY) } });
    await prisma.pass.update({ where: { id: tooLate.passId }, data: { endsAt: new Date(Date.now() + 20 * DAY) } });
    await prisma.pass.update({ where: { id: monthly.passId }, data: { endsAt: new Date(Date.now() + 60 * DAY) } });

    failingEmailRecipients.add(due.cyclist.email);
    await sendPassRenewalNotices();
    expect((await prisma.pass.findUniqueOrThrow({ where: { id: due.passId } })).renewalNoticeFor).toBeNull();
    failingEmailRecipients.delete(due.cyclist.email);

    sentEmails.length = 0;
    await sendPassRenewalNotices();
    const mails = sentEmails.filter((m) => [due, tooLate, monthly].some((x) => x.cyclist.email === m.to));
    expect(mails).toHaveLength(1);
    expect(mails[0].to).toBe(due.cyclist.email);
    expect(mails[0].html).toMatch(/L215-1/);
    expect(mails[0].html).toMatch(/249,00/);
    const marked = await prisma.pass.findUniqueOrThrow({ where: { id: due.passId } });
    expect(marked.renewalNoticeFor?.getTime()).toBe(marked.endsAt!.getTime());
    expect(await prisma.auditLog.count({ where: { action: 'pass.renewal_notice', targetId: due.passId } })).toBe(1);

    sentEmails.length = 0;
    await sendPassRenewalNotices();
    expect(sentEmails.filter((m) => m.to === due.cyclist.email)).toHaveLength(0);
  });

  it('withdrawalSplit : jours entamés, plafonné à ce qui reste acquis', () => {
    const start = new Date('2026-01-01T00:00:00Z');
    const end = new Date('2026-01-31T00:00:00Z');
    const at = (d: number) => new Date(start.getTime() + d * DAY);
    expect(withdrawalSplit({ total: 30, acquired: 30, periodStart: start, periodEnd: end, at: at(0), owesElapsed: true })).toEqual({ owed: 0, refund: 30 });
    expect(withdrawalSplit({ total: 30, acquired: 30, periodStart: start, periodEnd: end, at: at(0.01), owesElapsed: true })).toEqual({ owed: 1, refund: 29 });
    expect(withdrawalSplit({ total: 30, acquired: 30, periodStart: start, periodEnd: end, at: at(40), owesElapsed: true })).toEqual({ owed: 30, refund: 0 });
    expect(withdrawalSplit({ total: 30, acquired: 10, periodStart: start, periodEnd: end, at: at(20), owesElapsed: true })).toEqual({ owed: 10, refund: 0 });
    expect(withdrawalSplit({ total: 30, acquired: 30, periodStart: start, periodEnd: end, at: at(20), owesElapsed: false })).toEqual({ owed: 0, refund: 30 });
  });
});
