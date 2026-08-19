import { describe, it, expect } from 'vitest';
import { prisma } from '../src/prisma.js';
import { api, signup, auth, createApprovedConcierge, window, ADMIN_CODE } from './helpers.js';

/**
 * A PIN is 4 digits, so two active reservations across the platform sharing the
 * same one is ordinary — not a corner case. Here the collision is forced instead
 * of waited for.
 */
async function bookWithPin(pin: string, dayOffset: number) {
  const { concierge, owner } = await createApprovedConcierge(2);
  const cyclist = await signup('cyclist');
  const created = await api()
    .post('/api/reservations')
    .set(auth(cyclist.token))
    .send({ concierge_id: concierge.id, ...window(dayOffset) });
  await prisma.validationCode.update({
    where: { reservationId: created.body.id },
    data: { pinCode: pin },
  });
  await api().post(`/api/payments/${created.body.id}/confirm`).set(auth(cyclist.token));
  return { reservationId: created.body.id as string, owner, cyclist, concierge };
}

describe('check-in with colliding PINs', () => {
  it('checks in the caller own reservation, not the other owner one', async () => {
    const pin = '4242';
    const first = await bookWithPin(pin, 900);
    const second = await bookWithPin(pin, 901);

    // Each owner presents the same PIN; each must get their own booking.
    const one = await api()
      .post('/api/validation/check-in/pin')
      .set(auth(first.owner.token))
      .send({ pin_code: pin });
    expect(one.status).toBe(200);
    expect(one.body.reservation_id).toBe(first.reservationId);

    const two = await api()
      .post('/api/validation/check-in/pin')
      .set(auth(second.owner.token))
      .send({ pin_code: pin });
    expect(two.status).toBe(200);
    expect(two.body.reservation_id).toBe(second.reservationId);

    for (const booking of [first, second]) {
      const r = await prisma.reservation.findUnique({ where: { id: booking.reservationId } });
      expect(r?.status).toBe('in_progress');
    }
  });

  it('still refuses a PIN belonging to another owner', async () => {
    const booking = await bookWithPin('4343', 902);
    const intruder = await signup('owner');

    const res = await api()
      .post('/api/validation/check-in/pin')
      .set(auth(intruder.token))
      .send({ pin_code: '4343' });
    expect(res.status).toBe(404);

    const r = await prisma.reservation.findUnique({ where: { id: booking.reservationId } });
    expect(r?.status).not.toBe('in_progress');
  });

  it('tells an admin to use the QR code when a PIN is ambiguous', async () => {
    const pin = '4444';
    await bookWithPin(pin, 903);
    await bookWithPin(pin, 904);
    const admin = await signup('admin', { adminCode: ADMIN_CODE });

    const res = await api()
      .post('/api/validation/check-in/pin')
      .set(auth(admin.token))
      .send({ pin_code: pin });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/plusieurs réservations/i);
  });

  it('never reuses an active PIN within the same concierge', async () => {
    const { concierge, owner } = await createApprovedConcierge(5);
    const cyclist = await signup('cyclist');
    const ids: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      const created = await api()
        .post('/api/reservations')
        .set(auth(cyclist.token))
        .send({ concierge_id: concierge.id, ...window(910 + i) });
      ids.push(created.body.id);
    }

    const codes = await prisma.validationCode.findMany({
      where: { reservationId: { in: ids } },
      select: { pinCode: true },
    });
    expect(new Set(codes.map((c) => c.pinCode)).size).toBe(codes.length);
    expect(owner).toBeTruthy();
  });
});
