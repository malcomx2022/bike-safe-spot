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
});
