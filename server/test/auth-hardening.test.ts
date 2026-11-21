import { describe, it, expect } from 'vitest';
import { api, signup, auth, uniqueEmail, TEST_PASSWORD, refreshCookie } from './helpers.js';
import { env } from '../src/env.js';

async function signupRaw(email: string, password: string) {
  return api().post('/api/auth/signup').send({ acceptTerms: true, email, password, fullName: 'Policy Test', role: 'cyclist' });
}

describe('password policy', () => {
  it('rejects passwords missing a character class or too short', async () => {
    expect((await signupRaw(uniqueEmail('p'), 'short1A')).status).toBe(400); // < 8
    expect((await signupRaw(uniqueEmail('p'), 'alllower1')).status).toBe(400); // no uppercase
    expect((await signupRaw(uniqueEmail('p'), 'ALLUPPER1')).status).toBe(400); // no lowercase
    expect((await signupRaw(uniqueEmail('p'), 'NoDigitsHere')).status).toBe(400); // no digit
  });

  it('accepts a compliant password', async () => {
    expect((await signupRaw(uniqueEmail('p'), 'Valid1Pass')).status).toBe(201);
  });
});

describe('account lockout', () => {
  it('locks the account after too many failed logins, then rejects even the correct password', async () => {
    const acc = await signup('cyclist');
    // Exhaust the failure budget.
    for (let i = 0; i < env.authMaxFailedAttempts; i++) {
      const bad = await api().post('/api/auth/login').send({ email: acc.email, password: 'WrongPass1' });
      expect(bad.status).toBe(401);
    }
    // Now locked: even the correct password is refused with 423.
    const locked = await api().post('/api/auth/login').send({ email: acc.email, password: TEST_PASSWORD });
    expect(locked.status).toBe(423);
  });

  it('does not lock when a correct login resets the counter', async () => {
    const acc = await signup('cyclist');
    // A few failures, but fewer than the threshold...
    for (let i = 0; i < env.authMaxFailedAttempts - 1; i++) {
      await api().post('/api/auth/login').send({ email: acc.email, password: 'WrongPass1' });
    }
    // ...then a success resets the counter.
    const ok = await api().post('/api/auth/login').send({ email: acc.email, password: TEST_PASSWORD });
    expect(ok.status).toBe(200);
    // Another wrong attempt should not be enough to lock again immediately.
    const bad = await api().post('/api/auth/login').send({ email: acc.email, password: 'WrongPass1' });
    expect(bad.status).toBe(401);
    const stillOk = await api().post('/api/auth/login').send({ email: acc.email, password: TEST_PASSWORD });
    expect(stillOk.status).toBe(200);
  });
});

describe('refresh token rotation', () => {
  it('rotates the refresh token and rejects reuse of the old one', async () => {
    const email = uniqueEmail('rot');
    const signupRes = await api()
      .post('/api/auth/signup')
      .send({ acceptTerms: true, email, password: TEST_PASSWORD, fullName: 'Rot', role: 'cyclist' });
    const original = refreshCookie(signupRes);
    expect(signupRes.body.refreshToken).toBeUndefined();

    const first = await api().post('/api/auth/refresh').set('Cookie', original).send({});
    expect(first.status).toBe(200);
    expect(first.body.refreshToken).toBeUndefined();
    const rotated = refreshCookie(first);
    expect(rotated).not.toBe(original);

    // Reusing the original (now revoked) token is refused.
    const reuse = await api().post('/api/auth/refresh').set('Cookie', original).send({});
    expect(reuse.status).toBe(401);

    // Reuse of a revoked token revokes the whole family: the rotated token is dead too.
    const family = await api().post('/api/auth/refresh').set('Cookie', rotated).send({});
    expect(family.status).toBe(401);
  });

  it('revokes the refresh token on logout', async () => {
    const email = uniqueEmail('logout');
    const signupRes = await api()
      .post('/api/auth/signup')
      .send({ acceptTerms: true, email, password: TEST_PASSWORD, fullName: 'Logout', role: 'cyclist' });
    const rt = refreshCookie(signupRes);

    const logout = await api().post('/api/auth/logout').set('Cookie', rt).send({});
    expect(logout.status).toBe(204);

    const afterLogout = await api().post('/api/auth/refresh').set('Cookie', rt).send({});
    expect(afterLogout.status).toBe(401);
  });
});

describe('change password', () => {
  it('changes the password, enforces the policy, and invalidates old sessions', async () => {
    const email = uniqueEmail('cp');
    const signupRes = await api()
      .post('/api/auth/signup')
      .send({ acceptTerms: true, email, password: TEST_PASSWORD, fullName: 'CP', role: 'cyclist' });
    const token = signupRes.body.accessToken as string;
    const oldRefresh = refreshCookie(signupRes);

    // Wrong current password is refused.
    const wrong = await api()
      .post('/api/auth/change-password')
      .set(auth(token))
      .send({ currentPassword: 'WrongPass1', newPassword: 'BrandNew1' });
    expect(wrong.status).toBe(400);

    // Weak new password is refused by the policy.
    const weak = await api()
      .post('/api/auth/change-password')
      .set(auth(token))
      .send({ currentPassword: TEST_PASSWORD, newPassword: 'weak' });
    expect(weak.status).toBe(400);

    // Valid change returns a fresh session.
    const ok = await api()
      .post('/api/auth/change-password')
      .set(auth(token))
      .send({ currentPassword: TEST_PASSWORD, newPassword: 'BrandNew1' });
    expect(ok.status).toBe(200);
    expect(ok.body.refreshToken).toBeUndefined();
    expect(refreshCookie(ok)).toMatch(/^bsc_refresh=/);

    // Old refresh token is now revoked.
    const oldSession = await api().post('/api/auth/refresh').set('Cookie', oldRefresh).send({});
    expect(oldSession.status).toBe(401);

    // Login works with the new password, not the old one.
    expect((await api().post('/api/auth/login').send({ email, password: TEST_PASSWORD })).status).toBe(401);
    expect((await api().post('/api/auth/login').send({ email, password: 'BrandNew1' })).status).toBe(200);
  });

  it('requires authentication', async () => {
    const res = await api()
      .post('/api/auth/change-password')
      .send({ currentPassword: TEST_PASSWORD, newPassword: 'BrandNew1' });
    expect(res.status).toBe(401);
  });
});
