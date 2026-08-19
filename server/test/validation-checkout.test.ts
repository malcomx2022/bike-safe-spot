import { describe, it, expect } from 'vitest';
import { api, signup, auth, createApprovedConcierge, window } from './helpers.js';

/** Réserve, paie si demandé, et renvoie l'id + le code de validation. */
async function book(dayOffset: number, { pay = true }: { pay?: boolean } = {}) {
  const { concierge, owner, admin } = await createApprovedConcierge(3);
  const cyclist = await signup('cyclist');
  const created = await api()
    .post('/api/reservations')
    .set(auth(cyclist.token))
    .send({ concierge_id: concierge.id, ...window(dayOffset) });
  if (pay) await api().post(`/api/payments/${created.body.id}/confirm`).set(auth(cyclist.token));
  const code = await api()
    .get(`/api/validation/reservation/${created.body.id}`)
    .set(auth(cyclist.token));
  return { id: created.body.id as string, code: code.body, owner, admin, cyclist };
}

const checkIn = (ownerToken: string, pin: string) =>
  api().post('/api/validation/check-in/pin').set(auth(ownerToken)).send({ pin_code: pin });

const checkOut = (ownerToken: string, id: string) =>
  api().post('/api/validation/check-out').set(auth(ownerToken)).send({ reservation_id: id });

describe('check-out', () => {
  it('closes a reservation that is actually in progress', async () => {
    const { id, code, owner, cyclist } = await book(700);
    await checkIn(owner.token, code.pin_code);

    const res = await checkOut(owner.token, id);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const reservation = await api().get(`/api/reservations/${id}`).set(auth(cyclist.token));
    expect(reservation.body.status).toBe('completed');
  });

  it('refuses a second check-out, which would add the surcharge again', async () => {
    const { id, code, owner, cyclist } = await book(701);
    await checkIn(owner.token, code.pin_code);
    await checkOut(owner.token, id);

    const before = await api().get(`/api/reservations/${id}`).set(auth(cyclist.token));
    const again = await checkOut(owner.token, id);
    expect(again.status).toBe(409);

    // Le montant ne bouge pas : le rejeu ne renchérit plus la réservation.
    const after = await api().get(`/api/reservations/${id}`).set(auth(cyclist.token));
    expect(after.body.total_amount).toBe(before.body.total_amount);
  });

  it('refuses to check out a reservation that was never checked in', async () => {
    const { id, owner } = await book(702);
    const res = await checkOut(owner.token, id);
    expect(res.status).toBe(409);
  });

  it('refuses to check out an unpaid reservation', async () => {
    const { id, owner } = await book(703, { pay: false });
    const res = await checkOut(owner.token, id);
    expect(res.status).toBe(409);
  });

  it('refuses to check out a cancelled reservation', async () => {
    const { id, code, owner, cyclist } = await book(704);
    await checkIn(owner.token, code.pin_code);
    // Une réservation en cours n'est plus annulable : on en annule une autre.
    const other = await book(705);
    await api().post(`/api/reservations/${other.id}/cancel`).set(auth(other.cyclist.token));

    const res = await checkOut(other.owner.token, other.id);
    expect(res.status).toBe(409);
    expect(id && code && cyclist).toBeTruthy();
  });

  it('denies the check-out of another owner’s reservation', async () => {
    const { id, code, owner } = await book(706);
    await checkIn(owner.token, code.pin_code);
    const stranger = await signup('owner');

    const res = await checkOut(stranger.token, id);
    expect(res.status).toBe(403);
  });
});
