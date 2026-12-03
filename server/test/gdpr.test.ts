import { describe, it, expect } from 'vitest';
import { prisma } from '../src/prisma.js';
import { api, signup, auth, createApprovedConcierge, window as bookingWindow, TEST_PASSWORD } from './helpers.js';

describe('GDPR export and account deletion', () => {
  it('exports the account data without any secret', async () => {
    const acc = await signup('cyclist');
    const res = await api().get('/api/profiles/me/export').set(auth(acc.token));

    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toContain('mes-donnees-bikeconciergerie.json');
    expect(res.body.account.email).toBe(acc.email);
    expect(res.body.account.terms_accepted_at).toBeTruthy();
    expect(Array.isArray(res.body.reservations)).toBe(true);

    const dump = JSON.stringify(res.body);
    expect(dump).not.toContain('passwordHash');
    expect(dump).not.toContain('totpSecret');
    expect(dump).not.toContain('password_hash');
  });

  it('refuses deletion without the current password', async () => {
    const acc = await signup('cyclist');
    const res = await api()
      .delete('/api/profiles/me')
      .set(auth(acc.token))
      .send({ password: 'not-my-password' });
    expect(res.status).toBe(401);
  });

  it('refuses deletion while a reservation is still running', async () => {
    const { concierge } = await createApprovedConcierge();
    const cyclist = await signup('cyclist');

    const booking = await api()
      .post('/api/reservations')
      .set(auth(cyclist.token))
      .send({ concierge_id: concierge.id, ...bookingWindow(700) });
    expect(booking.status).toBe(201);

    const res = await api()
      .delete('/api/profiles/me')
      .set(auth(cyclist.token))
      .send({ password: TEST_PASSWORD });
    expect(res.status).toBe(409);
  });

  it('anonymises the account and closes every session', async () => {
    const acc = await signup('cyclist');
    const email = acc.email;

    const res = await api()
      .delete('/api/profiles/me')
      .set(auth(acc.token))
      .send({ password: TEST_PASSWORD });
    expect(res.status).toBe(204);

    const user = await prisma.user.findUnique({
      where: { id: acc.userId },
      include: { profile: true },
    });
    expect(user?.deletedAt).toBeInstanceOf(Date);
    expect(user?.isActive).toBe(false);
    expect(user?.email).not.toBe(email);
    expect(user?.email).toContain('@anonymized.invalid');
    expect(user?.profile?.fullName).toBe('Compte supprimé');
    expect(user?.profile?.phone).toBeNull();

    // The old token is dead and the old address can no longer log in.
    const me = await api().get('/api/auth/me').set(auth(acc.token));
    expect(me.status).toBe(403);
    const login = await api().post('/api/auth/login').send({ email, password: TEST_PASSWORD });
    expect(login.status).toBe(401);

    // The freed address can be reused for a brand-new account.
    const again = await api()
      .post('/api/auth/signup')
      .send({ email, password: TEST_PASSWORD, fullName: 'Nouveau', role: 'cyclist', acceptTerms: true });
    expect(again.status).toBe(201);
  });

  it('deactivates the listings of a deleted owner', async () => {
    const { owner, concierge } = await createApprovedConcierge();

    const res = await api()
      .delete('/api/profiles/me')
      .set(auth(owner.token))
      .send({ password: TEST_PASSWORD });
    expect(res.status).toBe(204);

    const listing = await prisma.conciergeService.findUnique({ where: { id: concierge.id } });
    expect(listing?.isActive).toBe(false);
  });

  // ---- P1-15 ----

  it('never exports the calendar feed secret of an owner listing', async () => {
    const { owner, concierge } = await createApprovedConcierge();
    const row = await prisma.conciergeService.findUniqueOrThrow({ where: { id: concierge.id } });

    const res = await api().get('/api/profiles/me/export').set(auth(owner.token));
    expect(res.status).toBe(200);
    expect(res.body.concierges).toHaveLength(1);
    expect(res.body.concierges[0].name).toBe(concierge.name);
    const dump = JSON.stringify(res.body);
    expect(dump).not.toContain(row.calendarSecret);
    expect(dump).not.toContain('calendarSecret');
  });

  /** Un cycliste avec une réservation payée, une demande particulière et un litige ouvert. */
  async function cyclistWithDispute() {
    const { concierge, admin } = await createApprovedConcierge();
    const cyclist = await signup('cyclist');
    // Un échec de connexion laisse l'email et l'IP dans le journal d'audit.
    await api().post('/api/auth/login').send({ email: cyclist.email, password: 'Mauvais123' });
    const booking = await api()
      .post('/api/reservations')
      .set(auth(cyclist.token))
      .send({ concierge_id: concierge.id, ...bookingWindow(710), special_requests: 'Vélo cargo, je suis en fauteuil.' });
    await api().post(`/api/payments/${booking.body.id}/pay`).set(auth(cyclist.token));
    const dispute = await api()
      .post('/api/disputes')
      .set(auth(cyclist.token))
      .send({ reservation_id: booking.body.id, reason: 'Mon vélo a été rayé, voici mon numéro : 06 00 00 00 00.' });
    expect(dispute.status).toBe(201);
    // Séjour terminé : seule la présence du litige peut encore retenir le compte.
    await prisma.reservation.update({ where: { id: booking.body.id }, data: { status: 'completed' } });
    return { admin, cyclist, reservationId: booking.body.id as string, disputeId: dispute.body.id as string };
  }

  it('refuses deletion while a dispute is still open', async () => {
    const { cyclist } = await cyclistWithDispute();
    const res = await api().delete('/api/profiles/me').set(auth(cyclist.token)).send({ password: TEST_PASSWORD });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/litige/);
  });

  it('erases free text and audit identifiers, keeping the accounting rows', async () => {
    const { admin, cyclist, reservationId, disputeId } = await cyclistWithDispute();
    const rejected = await api()
      .post(`/api/disputes/${disputeId}/reject`)
      .set(auth(admin.token))
      .send({ resolution: 'Rayure antérieure au dépôt, selon les photos de M. Test User.' });
    expect(rejected.status).toBe(200);

    // Une décision de l'hôte laisse un motif sur la réservation et dans le journal d'audit.
    await prisma.reservation.update({
      where: { id: reservationId },
      data: { cancelledBy: 'owner', cancellationReason: 'M. Test User a été désagréable au téléphone' },
    });
    await prisma.auditLog.create({
      data: {
        action: 'reservation.owner_cancel',
        targetType: 'reservation',
        targetId: reservationId,
        metadata: { reason: 'M. Test User a été désagréable au téléphone', refund_amount: 4 },
      },
    });

    const res = await api().delete('/api/profiles/me').set(auth(cyclist.token)).send({ password: TEST_PASSWORD });
    expect(res.status).toBe(204);

    const erased = await prisma.reservation.findUniqueOrThrow({ where: { id: reservationId } });
    expect(erased.cancellationReason).toBe('[contenu supprimé]');
    expect(erased.cancelledBy).toBe('owner');
    const hostAudit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'reservation.owner_cancel', targetId: reservationId },
    });
    expect(hostAudit.metadata).toEqual({ refund_amount: 4 });

    // La réservation et le litige restent, avec leurs montants ; leur texte libre a disparu.
    const reservation = await prisma.reservation.findUniqueOrThrow({ where: { id: reservationId } });
    expect(reservation.specialRequests).toBeNull();
    expect(Number(reservation.totalAmount)).toBeGreaterThan(0);
    const dispute = await prisma.dispute.findUniqueOrThrow({ where: { id: disputeId } });
    expect(dispute.reason).toBe('[contenu supprimé]');
    expect(dispute.resolution).toBe('[contenu supprimé]');
    expect(dispute.status).toBe('rejected');

    // Le journal d'audit garde les lignes, sans l'email ni l'adresse IP de la personne.
    const mine = await prisma.auditLog.findMany({
      where: { OR: [{ actorId: cyclist.userId }, { targetId: cyclist.userId }] },
    });
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.some((l) => l.action === 'auth.login_failed')).toBe(true);
    for (const line of mine) {
      expect(line.ip).toBeNull();
      expect(JSON.stringify(line.metadata ?? {})).not.toContain(cyclist.email);
    }
    // La décision de l'admin reste tracée, sans son texte libre.
    const decision = await prisma.auditLog.findFirstOrThrow({ where: { action: 'dispute.reject', targetId: disputeId } });
    expect(decision.actorId).toBe(admin.userId);
    expect(JSON.stringify(decision.metadata)).not.toContain('Rayure');
    expect((decision.metadata as { reservation_id: string }).reservation_id).toBe(reservationId);
  });
});
