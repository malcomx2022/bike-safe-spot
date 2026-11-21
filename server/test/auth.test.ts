import { describe, it, expect } from 'vitest';
import { api, signup, auth, uniqueEmail, ADMIN_CODE, TEST_PASSWORD, refreshCookie } from './helpers.js';
import { prisma } from '../src/prisma.js';
import { TERMS_VERSION } from '../src/routes/auth.js';

describe('auth', () => {
  it('signs up a cyclist and returns tokens', async () => {
    const email = uniqueEmail('cyclist');
    const res = await api()
      .post('/api/auth/signup')
      .send({ acceptTerms: true, email, password: TEST_PASSWORD, fullName: 'Jean Test', role: 'cyclist' });
    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('cyclist');
    expect(res.body.accessToken).toBeTruthy();
    // The refresh token must only travel in the httpOnly cookie, never in JSON.
    expect(res.body.refreshToken).toBeUndefined();
    expect(refreshCookie(res)).toMatch(/^bsc_refresh=/);
  });

  it('rejects admin signup without the admin code (403)', async () => {
    const res = await api()
      .post('/api/auth/signup')
      .send({ acceptTerms: true, email: uniqueEmail('hacker'), password: TEST_PASSWORD, fullName: 'Mallory', role: 'admin' });
    expect(res.status).toBe(403);
  });

  it('allows admin signup with the correct code', async () => {
    const res = await api().post('/api/auth/signup').send({ acceptTerms: true,
      email: uniqueEmail('admin'),
      password: TEST_PASSWORD,
      fullName: 'Admin',
      role: 'admin',
      adminCode: ADMIN_CODE,
    });
    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('admin');
  });

  it('rejects a weak password at signup (policy)', async () => {
    const res = await api()
      .post('/api/auth/signup')
      .send({ acceptTerms: true, email: uniqueEmail('weak'), password: 'pass1234', fullName: 'Weak Pw', role: 'cyclist' });
    expect(res.status).toBe(400);
  });

  it('logs in with valid credentials and rejects wrong password', async () => {
    const acc = await signup('cyclist');
    const ok = await api().post('/api/auth/login').send({ email: acc.email, password: TEST_PASSWORD });
    expect(ok.status).toBe(200);
    const bad = await api().post('/api/auth/login').send({ email: acc.email, password: 'wrong' });
    expect(bad.status).toBe(401);
  });

  it('returns the current user from /me', async () => {
    const acc = await signup('owner');
    const res = await api().get('/api/auth/me').set(auth(acc.token));
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe(acc.email);
    expect(res.body.user.role).toBe('owner');
  });
  it('rejects signup without an explicit terms consent', async () => {
    const missing = await api()
      .post('/api/auth/signup')
      .send({ email: uniqueEmail('noconsent'), password: TEST_PASSWORD, fullName: 'No Consent', role: 'cyclist' });
    expect(missing.status).toBe(400);

    const refused = await api().post('/api/auth/signup').send({
      email: uniqueEmail('refused'),
      password: TEST_PASSWORD,
      fullName: 'Refused Consent',
      role: 'cyclist',
      acceptTerms: false,
    });
    expect(refused.status).toBe(400);
  });

  it('records when and which terms version the user accepted', async () => {
    const acc = await signup('cyclist');
    const user = await prisma.user.findUnique({
      where: { id: acc.userId },
      select: { termsAcceptedAt: true, termsVersion: true },
    });
    expect(user?.termsAcceptedAt).toBeInstanceOf(Date);
    expect(user?.termsVersion).toBe(TERMS_VERSION);
  });
});
