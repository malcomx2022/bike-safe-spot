import { describe, it, expect } from 'vitest';
import { api, signup, auth, createApprovedConcierge, window as bookingWindow } from './helpers.js';

describe('owner calendar feed (iCal)', () => {
  it('revokes a shared link when the owner regenerates it, and only that one', async () => {
    const first = await createApprovedConcierge();
    const second = await createApprovedConcierge();

    const url = async (id: string, token: string) =>
      (await api().get(`/api/concierges/${id}/calendar-url`).set(auth(token))).body.url as string;

    const oldUrl = await url(first.concierge.id, first.owner.token);
    const untouched = await url(second.concierge.id, second.owner.token);
    const path = (u: string) => u.replace(/^https?:\/\/[^/]+/, '');

    expect((await api().get(path(oldUrl))).status).toBe(200);

    const regen = await api()
      .post(`/api/concierges/${first.concierge.id}/calendar-url/regenerate`)
      .set(auth(first.owner.token));
    expect(regen.status).toBe(200);
    expect(regen.body.url).not.toBe(oldUrl);

    // L'ancien lien ne fonctionne plus, le nouveau oui.
    expect((await api().get(path(oldUrl))).status).toBe(401);
    expect((await api().get(path(regen.body.url))).status).toBe(200);
    // Le lien d'une autre conciergerie n'est pas affecté.
    expect((await api().get(path(untouched))).status).toBe(200);
  });

  it('denies regeneration to someone who does not own the concierge', async () => {
    const { concierge } = await createApprovedConcierge();
    const stranger = await signup('owner');
    const res = await api()
      .post(`/api/concierges/${concierge.id}/calendar-url/regenerate`)
      .set(auth(stranger.token));
    expect(res.status).toBe(403);
  });

  it('answers 401, not 404, for an unknown concierge id', async () => {
    const res = await api()
      .get('/api/concierges/00000000-0000-0000-0000-000000000000/calendar.ics?token=deadbeef');
    expect(res.status).toBe(401);
  });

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
