import { describe, it, expect } from 'vitest';
import { api, auth, signup, createApprovedConcierge } from './helpers.js';
import { sentEmails } from '../src/email.js';
import { sendDueReminders } from '../src/reminders.js';

function book(token: string, conciergeId: string, start: string, end: string) {
  return api().post('/api/reservations').set(auth(token)).send({ concierge_id: conciergeId, start_date: start, end_date: end });
}

// A window offset from now by `hoursFromNow`, lasting `durationH` hours.
function soon(hoursFromNow: number, durationH = 2) {
  const start = new Date(Date.now() + hoursFromNow * 3_600_000);
  const end = new Date(start.getTime() + durationH * 3_600_000);
  return { start: start.toISOString(), end: end.toISOString() };
}

describe('owner alert on new reservation', () => {
  it('emails the concierge owner when a reservation is created', async () => {
    const { concierge, owner } = await createApprovedConcierge(3);
    const cyclist = await signup('cyclist');
    const w = soon(100); // far future — no reminder interference
    const res = await book(cyclist.token, concierge.id, w.start, w.end);
    expect(res.status).toBe(201);

    const alert = sentEmails.find((m) => m.to === owner.email && m.subject.startsWith('Nouvelle réservation'));
    expect(alert).toBeTruthy();
    expect(alert!.html).toContain(concierge.name);
  });
});

describe('reservation reminders', () => {
  it('reminds the cyclist for a reservation within the lead window, exactly once', async () => {
    const { concierge } = await createApprovedConcierge(3);
    const cyclist = await signup('cyclist');
    const w = soon(2); // starts in 2h, inside the default 24h lead window
    const r = await book(cyclist.token, concierge.id, w.start, w.end);
    expect(r.status).toBe(201);

    const before = sentEmails.filter((m) => m.to === cyclist.email && m.subject.startsWith('Rappel')).length;
    const sent = await sendDueReminders();
    expect(sent).toBeGreaterThanOrEqual(1);
    const after = sentEmails.filter((m) => m.to === cyclist.email && m.subject.startsWith('Rappel')).length;
    expect(after).toBe(before + 1);

    // A second run must not re-send (reminder_sent_at already set).
    await sendDueReminders();
    const afterSecond = sentEmails.filter((m) => m.to === cyclist.email && m.subject.startsWith('Rappel')).length;
    expect(afterSecond).toBe(before + 1);
  });

  it('does not remind a reservation starting beyond the lead window', async () => {
    const { concierge } = await createApprovedConcierge(3);
    const cyclist = await signup('cyclist');
    const w = soon(72); // 3 days out — beyond the 24h lead window
    await book(cyclist.token, concierge.id, w.start, w.end);

    await sendDueReminders();
    const reminders = sentEmails.filter((m) => m.to === cyclist.email && m.subject.startsWith('Rappel'));
    expect(reminders.length).toBe(0);
  });

  it('does not remind a cancelled reservation', async () => {
    const { concierge } = await createApprovedConcierge(3);
    const cyclist = await signup('cyclist');
    const w = soon(3);
    const r = await book(cyclist.token, concierge.id, w.start, w.end);
    await api().post(`/api/reservations/${r.body.id}/cancel`).set(auth(cyclist.token));

    await sendDueReminders();
    const reminders = sentEmails.filter((m) => m.to === cyclist.email && m.subject.startsWith('Rappel'));
    expect(reminders.length).toBe(0);
  });

  it('exposes an admin-only manual trigger', async () => {
    const { admin } = await createApprovedConcierge(3);
    const cyclist = await signup('cyclist');
    expect((await api().post('/api/admin/reminders/run').set(auth(cyclist.token))).status).toBe(403);
    const run = await api().post('/api/admin/reminders/run').set(auth(admin.token));
    expect(run.status).toBe(200);
    expect(typeof run.body.sent).toBe('number');
  });
});
