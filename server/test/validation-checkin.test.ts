import { describe, it, expect } from 'vitest';
import { api, signup, auth, createApprovedConcierge, window } from './helpers.js';
import { prisma } from '../src/prisma.js';

/** Crée une réservation et renvoie son code de validation (QR + PIN). */
async function bookAndGetCode(dayOffset: number) {
  const { concierge, owner, admin } = await createApprovedConcierge(2);
  const cyclist = await signup('cyclist');
  const created = await api()
    .post('/api/reservations')
    .set(auth(cyclist.token))
    .send({ concierge_id: concierge.id, ...window(dayOffset) });
  const code = await api()
    .get(`/api/validation/reservation/${created.body.id}`)
    .set(auth(cyclist.token));
  return { reservationId: created.body.id as string, code: code.body, owner, admin, cyclist };
}

describe('check-in', () => {
  it('refuses a PIN check-in while the reservation is unpaid', async () => {
    const { code, owner } = await bookAndGetCode(20);

    const res = await api()
      .post('/api/validation/check-in/pin')
      .set(auth(owner.token))
      .send({ pin_code: code.pin_code });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/pas payée/i);
  });

  it('refuses a QR check-in while the reservation is unpaid', async () => {
    const { code, owner } = await bookAndGetCode(21);

    const res = await api()
      .post('/api/validation/check-in/qr')
      .set(auth(owner.token))
      .send({ qr_code: code.qr_code });

    expect(res.status).toBe(409);
  });

  it('accepts the check-in once the reservation is paid, moving it to in_progress', async () => {
    const { reservationId, code, owner, cyclist } = await bookAndGetCode(22);
    await api().post(`/api/payments/${reservationId}/confirm`).set(auth(cyclist.token));

    const res = await api()
      .post('/api/validation/check-in/pin')
      .set(auth(owner.token))
      .send({ pin_code: code.pin_code });

    expect(res.status).toBe(200);
    expect(res.body.is_validated).toBe(true);

    const reservation = await api().get(`/api/reservations/${reservationId}`).set(auth(cyclist.token));
    expect(reservation.body.status).toBe('in_progress');
  });

  it('refuses the check-in of a cancelled reservation', async () => {
    const { reservationId, code, owner, cyclist } = await bookAndGetCode(23);
    await api().post(`/api/payments/${reservationId}/confirm`).set(auth(cyclist.token));
    await api().post(`/api/reservations/${reservationId}/cancel`).set(auth(cyclist.token));

    const res = await api()
      .post('/api/validation/check-in/pin')
      .set(auth(owner.token))
      .send({ pin_code: code.pin_code });

    expect(res.status).toBe(409);
  });

  // Lot C — un remboursement partiel (geste commercial, litige) laisse la réservation due :
  // le code de dépôt restait affiché côté front, mais le check-in répondait « pas payée ».
  it('accepte le dépôt d’une réservation partiellement remboursée', async () => {
    const { reservationId, code, owner, cyclist } = await bookAndGetCode(24);
    await api().post(`/api/payments/${reservationId}/confirm`).set(auth(cyclist.token));
    await prisma.reservation.update({ where: { id: reservationId }, data: { paymentStatus: 'partially_refunded' } });

    const res = await api().post('/api/validation/check-in/pin').set(auth(owner.token)).send({ pin_code: code.pin_code });
    expect(res.status).toBe(200);
  });

  it('refuse toujours le dépôt d’une réservation intégralement remboursée (409)', async () => {
    const { reservationId, code, owner, cyclist } = await bookAndGetCode(25);
    await api().post(`/api/payments/${reservationId}/confirm`).set(auth(cyclist.token));
    await prisma.reservation.update({ where: { id: reservationId }, data: { paymentStatus: 'refunded' } });

    const res = await api().post('/api/validation/check-in/pin').set(auth(owner.token)).send({ pin_code: code.pin_code });
    expect(res.status).toBe(409);
  });
});
