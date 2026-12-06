import { describe, it, expect } from 'vitest';
import { api, auth, signup, createApprovedConcierge } from './helpers.js';
import { NOTIFICATION_TYPES } from '../src/notifications.js';
import { prisma } from '../src/prisma.js';
import { sentPush } from '../src/push.js';
import { sentEmails } from '../src/email.js';
import { sendDueReminders } from '../src/reminders.js';

const SUB = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
  keys: { p256dh: 'p256dh-key', auth: 'auth-key' },
};

function soon(hoursFromNow: number, durationH = 2) {
  const start = new Date(Date.now() + hoursFromNow * 3_600_000);
  const end = new Date(start.getTime() + durationH * 3_600_000);
  return { start: start.toISOString(), end: end.toISOString() };
}

describe('web push subscriptions', () => {
  it('exposes the (possibly empty) VAPID public key without auth', async () => {
    const res = await api().get('/api/push/public-key');
    expect(res.status).toBe(200);
    expect(typeof res.body.key).toBe('string');
  });

  it('requires auth to subscribe', async () => {
    const res = await api().post('/api/push/subscribe').send(SUB);
    expect(res.status).toBe(401);
  });

  it('stores, upserts and removes a subscription for the user', async () => {
    const cyclist = await signup('cyclist');
    const endpoint = `https://fcm.googleapis.com/fcm/send/${cyclist.userId}`;
    const sub = { endpoint, keys: { p256dh: 'k1', auth: 'a1' } };

    const created = await api().post('/api/push/subscribe').set(auth(cyclist.token)).send(sub);
    expect(created.status).toBe(201);
    let row = await prisma.pushSubscription.findUnique({ where: { endpoint } });
    expect(row?.userId).toBe(cyclist.userId);
    expect(row?.p256dh).toBe('k1');

    // Re-subscribing the same endpoint upserts (no duplicate, keys refreshed).
    await api()
      .post('/api/push/subscribe')
      .set(auth(cyclist.token))
      .send({ endpoint, keys: { p256dh: 'k2', auth: 'a2' } });
    const all = await prisma.pushSubscription.findMany({ where: { endpoint } });
    expect(all).toHaveLength(1);
    expect(all[0].p256dh).toBe('k2');

    const removed = await api().post('/api/push/unsubscribe').set(auth(cyclist.token)).send({ endpoint });
    expect(removed.status).toBe(200);
    row = await prisma.pushSubscription.findUnique({ where: { endpoint } });
    expect(row).toBeNull();
  });

  it('rejects a malformed subscription', async () => {
    const cyclist = await signup('cyclist');
    const res = await api()
      .post('/api/push/subscribe')
      .set(auth(cyclist.token))
      .send({ endpoint: 'not-a-url', keys: {} });
    expect(res.status).toBe(400);
  });
});

describe('payment confirmation pushes the cyclist', () => {
  async function bookAndPay(conciergeId: string, cyclistToken: string) {
    const w = soon(100);
    const created = await api()
      .post('/api/reservations')
      .set(auth(cyclistToken))
      .send({ concierge_id: conciergeId, start_date: w.start, end_date: w.end });
    await api().post(`/api/payments/${created.body.id}/confirm`).set(auth(cyclistToken));
    return created.body.id;
  }

  it('pushes a confirmation to the cyclist on payment', async () => {
    const { concierge } = await createApprovedConcierge(3);
    const cyclist = await signup('cyclist');
    await api()
      .post('/api/push/subscribe')
      .set(auth(cyclist.token))
      .send({ endpoint: `https://fcm.googleapis.com/fcm/send/pay-${cyclist.userId}`, keys: { p256dh: 'k', auth: 'a' } });

    const before = sentPush.filter((p) => p.userId === cyclist.userId).length;
    await bookAndPay(concierge.id, cyclist.token);
    const mine = sentPush.filter((p) => p.userId === cyclist.userId);
    expect(mine.length).toBe(before + 1);
    expect(mine.at(-1)!.payload.title).toBe('Paiement confirmé');
    expect(mine.at(-1)!.payload.url).toBe('/reservations');
  });

  it('does not push the confirmation when the cyclist opted out of push payment_receipt', async () => {
    const { concierge } = await createApprovedConcierge(3);
    const cyclist = await signup('cyclist');
    await api()
      .post('/api/push/subscribe')
      .set(auth(cyclist.token))
      .send({ endpoint: `https://fcm.googleapis.com/fcm/send/pay-optout-${cyclist.userId}`, keys: { p256dh: 'k', auth: 'a' } });
    await api()
      .patch('/api/profiles/me/push-notifications')
      .set(auth(cyclist.token))
      .send({ payment_receipt: false });

    const before = sentPush.filter((p) => p.userId === cyclist.userId).length;
    await bookAndPay(concierge.id, cyclist.token);
    expect(sentPush.filter((p) => p.userId === cyclist.userId).length).toBe(before);
  });
});

describe('owner alert also pushes on new reservation', () => {
  it('pushes the concierge owner when a reservation is created', async () => {
    const { concierge, owner } = await createApprovedConcierge(3);
    const endpoint = `https://fcm.googleapis.com/fcm/send/owner-${owner.userId}`;
    await api()
      .post('/api/push/subscribe')
      .set(auth(owner.token))
      .send({ endpoint, keys: { p256dh: 'k', auth: 'a' } });

    const cyclist = await signup('cyclist');
    const w = soon(100); // far future — no reminder interference
    const before = sentPush.filter((p) => p.userId === owner.userId).length;
    const res = await api()
      .post('/api/reservations')
      .set(auth(cyclist.token))
      .send({ concierge_id: concierge.id, start_date: w.start, end_date: w.end });
    expect(res.status).toBe(201);

    const mine = sentPush.filter((p) => p.userId === owner.userId);
    expect(mine.length).toBe(before + 1);
    expect(mine.at(-1)!.payload.title).toBe('Nouvelle réservation');
    expect(mine.at(-1)!.payload.body).toContain(concierge.name);
    expect(mine.at(-1)!.payload.url).toBe('/owner');
  });

  it('does not push the owner when they opted out of new_reservation', async () => {
    const { concierge, owner } = await createApprovedConcierge(3);
    const endpoint = `https://fcm.googleapis.com/fcm/send/owner-optout-${owner.userId}`;
    await api()
      .post('/api/push/subscribe')
      .set(auth(owner.token))
      .send({ endpoint, keys: { p256dh: 'k', auth: 'a' } });
    await api()
      .patch('/api/profiles/me/push-notifications')
      .set(auth(owner.token))
      .send({ new_reservation: false });

    const cyclist = await signup('cyclist');
    const w = soon(100);
    const before = sentPush.filter((p) => p.userId === owner.userId).length;
    await api()
      .post('/api/reservations')
      .set(auth(cyclist.token))
      .send({ concierge_id: concierge.id, start_date: w.start, end_date: w.end });

    const after = sentPush.filter((p) => p.userId === owner.userId).length;
    expect(after).toBe(before);
  });
});

describe('reservation reminder also pushes', () => {
  it('sends a push to the cyclist for a due reservation', async () => {
    const { concierge } = await createApprovedConcierge(3);
    const cyclist = await signup('cyclist');
    const endpoint = `https://fcm.googleapis.com/fcm/send/reminder-${cyclist.userId}`;
    await api()
      .post('/api/push/subscribe')
      .set(auth(cyclist.token))
      .send({ endpoint, keys: { p256dh: 'k', auth: 'a' } });

    const w = soon(2); // within the 24h lead window
    await api()
      .post('/api/reservations')
      .set(auth(cyclist.token))
      .send({ concierge_id: concierge.id, start_date: w.start, end_date: w.end });

    const before = sentPush.filter((p) => p.userId === cyclist.userId).length;
    await sendDueReminders();
    const mine = sentPush.filter((p) => p.userId === cyclist.userId);
    expect(mine.length).toBe(before + 1);
    expect(mine.at(-1)!.payload.title).toMatch(/[Rr]appel/);
    expect(mine.at(-1)!.payload.url).toBe('/reservations');
  });

  it('does not push when the cyclist opted out of push reminders', async () => {
    const { concierge } = await createApprovedConcierge(3);
    const cyclist = await signup('cyclist');
    const endpoint = `https://fcm.googleapis.com/fcm/send/optout-${cyclist.userId}`;
    await api()
      .post('/api/push/subscribe')
      .set(auth(cyclist.token))
      .send({ endpoint, keys: { p256dh: 'k', auth: 'a' } });
    await api()
      .patch('/api/profiles/me/push-notifications')
      .set(auth(cyclist.token))
      .send({ reservation_reminder: false });

    const w = soon(2);
    await api()
      .post('/api/reservations')
      .set(auth(cyclist.token))
      .send({ concierge_id: concierge.id, start_date: w.start, end_date: w.end });

    const before = sentPush.filter((p) => p.userId === cyclist.userId).length;
    await sendDueReminders();
    const after = sentPush.filter((p) => p.userId === cyclist.userId).length;
    expect(after).toBe(before);
  });
});

describe('email and push preferences are independent channels', () => {
  it('push and email preferences do not affect each other', async () => {
    const user = await signup('cyclist');
    // Default: both channels report all types enabled.
    const email0 = await api().get('/api/profiles/me/notifications').set(auth(user.token));
    const push0 = await api().get('/api/profiles/me/push-notifications').set(auth(user.token));
    const allEnabled = Object.fromEntries(NOTIFICATION_TYPES.map((t) => [t, true]));
    expect(email0.body).toEqual(allEnabled);
    expect(push0.body).toEqual(allEnabled);

    // Disable push for reservation_reminder only.
    await api()
      .patch('/api/profiles/me/push-notifications')
      .set(auth(user.token))
      .send({ reservation_reminder: false });

    const email1 = await api().get('/api/profiles/me/notifications').set(auth(user.token));
    const push1 = await api().get('/api/profiles/me/push-notifications').set(auth(user.token));
    // Email preference is untouched; push reflects the change.
    expect(email1.body.reservation_reminder).toBe(true);
    expect(push1.body.reservation_reminder).toBe(false);
  });

  it('a push reminder still fires when the email channel is off (and vice-versa)', async () => {
    const { concierge } = await createApprovedConcierge(3);
    const cyclist = await signup('cyclist');
    const endpoint = `https://fcm.googleapis.com/fcm/send/split-${cyclist.userId}`;
    await api()
      .post('/api/push/subscribe')
      .set(auth(cyclist.token))
      .send({ endpoint, keys: { p256dh: 'k', auth: 'a' } });
    // Turn OFF email reminders, leave push ON.
    await api()
      .patch('/api/profiles/me/notifications')
      .set(auth(cyclist.token))
      .send({ reservation_reminder: false });

    const w = soon(2);
    await api()
      .post('/api/reservations')
      .set(auth(cyclist.token))
      .send({ concierge_id: concierge.id, start_date: w.start, end_date: w.end });

    const beforeEmail = sentEmails.filter((m) => m.to === cyclist.email && m.subject.startsWith('Rappel')).length;
    const beforePush = sentPush.filter((p) => p.userId === cyclist.userId).length;
    await sendDueReminders();
    // Email suppressed, push delivered.
    expect(sentEmails.filter((m) => m.to === cyclist.email && m.subject.startsWith('Rappel')).length).toBe(beforeEmail);
    expect(sentPush.filter((p) => p.userId === cyclist.userId).length).toBe(beforePush + 1);
  });
});
