import { describe, it, expect } from 'vitest';
import { api, signup, auth, createApprovedConcierge, window as bookingWindow } from './helpers.js';

describe('owner calendar feed (iCal)', () => {
  it('serves the feed only with a valid token', async () => {
    const { concierge, owner } = await createApprovedConcierge();

    const urlRes = await api()
      .get(`/api/concierges/${concierge.id}/calendar-url`)
      .set(auth(owner.token));
    expect(urlRes.status).toBe(200);
    const token = new URL(urlRes.body.url).searchParams.get('token');
    expect(token).toBeTruthy();

    const ok = await api().get(`/api/concierges/${concierge.id}/calendar.ics?token=${token}`);
    expect(ok.status).toBe(200);
    expect(ok.headers['content-type']).toContain('text/calendar');
    expect(ok.text).toContain('BEGIN:VCALENDAR');
    expect(ok.text).toContain('END:VCALENDAR');

    const bad = await api().get(`/api/concierges/${concierge.id}/calendar.ics?token=deadbeef`);
    expect(bad.status).toBe(401);
    const none = await api().get(`/api/concierges/${concierge.id}/calendar.ics`);
    expect(none.status).toBe(401);
  });

  it('exposes booked slots without revealing who booked them', async () => {
    const { concierge, owner } = await createApprovedConcierge();
    const cyclist = await signup('cyclist');
    const slot = bookingWindow(800);

    const booking = await api()
      .post('/api/reservations')
      .set(auth(cyclist.token))
      .send({ concierge_id: concierge.id, ...slot });
    expect(booking.status).toBe(201);

    const urlRes = await api()
      .get(`/api/concierges/${concierge.id}/calendar-url`)
      .set(auth(owner.token));
    const token = new URL(urlRes.body.url).searchParams.get('token');
    const feed = await api().get(`/api/concierges/${concierge.id}/calendar.ics?token=${token}`);

    expect(feed.text).toContain(`UID:reservation-${booking.body.id}@bikeconciergerie`);
    expect(feed.text).toContain('DTSTART:20');
    // No personal data in a feed whose URL is a bearer secret.
    expect(feed.text).not.toContain(cyclist.email);
    expect(feed.text).not.toContain('Test User');
  });

  it('refuses the calendar URL to another owner', async () => {
    const { concierge } = await createApprovedConcierge();
    const intruder = await signup('owner');

    const res = await api()
      .get(`/api/concierges/${concierge.id}/calendar-url`)
      .set(auth(intruder.token));
    expect(res.status).toBe(403);
  });
});
