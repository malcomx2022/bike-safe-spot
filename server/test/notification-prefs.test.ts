import { describe, it, expect } from 'vitest';
import { api, auth, signup, createApprovedConcierge } from './helpers.js';
import { sentEmails } from '../src/email.js';
import { sendDueReminders } from '../src/reminders.js';
import { NOTIFICATION_TYPES } from '../src/notifications.js';

/** Tous les types actifs : dérivé de la source, pas réécrit à chaque ajout. */
const allEnabled = Object.fromEntries(NOTIFICATION_TYPES.map((t) => [t, true]));

function book(token: string, conciergeId: string, start: string, end: string) {
  return api().post('/api/reservations').set(auth(token)).send({ concierge_id: conciergeId, start_date: start, end_date: end });
}

function soon(hoursFromNow: number, durationH = 2) {
  const start = new Date(Date.now() + hoursFromNow * 3_600_000);
  const end = new Date(start.getTime() + durationH * 3_600_000);
  return { start: start.toISOString(), end: end.toISOString() };
}

describe('notification preferences', () => {
  it('returns all types enabled by default and persists toggles', async () => {
    const user = await signup('cyclist');
    const get = await api().get('/api/profiles/me/notifications').set(auth(user.token));
    expect(get.status).toBe(200);
    expect(get.body).toEqual(allEnabled);

    const patch = await api()
      .patch('/api/profiles/me/notifications')
      .set(auth(user.token))
      .send({ reservation_reminder: false });
    expect(patch.status).toBe(200);
    expect(patch.body.reservation_reminder).toBe(false);
    expect(patch.body.new_reservation).toBe(true);

    // Persisted across requests.
    const get2 = await api().get('/api/profiles/me/notifications').set(auth(user.token));
    expect(get2.body.reservation_reminder).toBe(false);
  });

  it('requires authentication', async () => {
    expect((await api().get('/api/profiles/me/notifications')).status).toBe(401);
  });

  it('skips the reservation reminder when the cyclist opted out', async () => {
    const { concierge } = await createApprovedConcierge(3);
    const cyclist = await signup('cyclist');
    await api().patch('/api/profiles/me/notifications').set(auth(cyclist.token)).send({ reservation_reminder: false });

    const w = soon(2);
    await book(cyclist.token, concierge.id, w.start, w.end);
    await sendDueReminders();

    const reminders = sentEmails.filter((m) => m.to === cyclist.email && m.subject.startsWith('Rappel'));
    expect(reminders.length).toBe(0);
  });

  it('skips the owner alert when the owner opted out', async () => {
    const { concierge, owner } = await createApprovedConcierge(3);
    await api().patch('/api/profiles/me/notifications').set(auth(owner.token)).send({ new_reservation: false });

    const cyclist = await signup('cyclist');
    const w = soon(100);
    const res = await book(cyclist.token, concierge.id, w.start, w.end);
    expect(res.status).toBe(201);

    const alerts = sentEmails.filter((m) => m.to === owner.email && m.subject.startsWith('Nouvelle réservation'));
    expect(alerts.length).toBe(0);
  });

  it('still sends the owner alert by default (no opt-out)', async () => {
    const { concierge, owner } = await createApprovedConcierge(3);
    const cyclist = await signup('cyclist');
    const w = soon(100);
    await book(cyclist.token, concierge.id, w.start, w.end);

    const alerts = sentEmails.filter((m) => m.to === owner.email && m.subject.startsWith('Nouvelle réservation'));
    expect(alerts.length).toBeGreaterThanOrEqual(1);
  });
});
