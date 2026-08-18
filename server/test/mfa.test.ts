import { describe, it, expect } from 'vitest';
import { api, auth, signup, uniqueEmail, TEST_PASSWORD } from './helpers.js';
import { generateTotp } from '../src/auth/totp.js';

/** Signs up a user and fully enables MFA; returns tokens, secret and recovery codes. */
async function enableMfa(email: string) {
  const signupRes = await api()
    .post('/api/auth/signup')
    .send({ acceptTerms: true, email, password: TEST_PASSWORD, fullName: 'MFA User', role: 'cyclist' });
  const token = signupRes.body.accessToken as string;

  const setup = await api().post('/api/auth/mfa/setup').set(auth(token));
  expect(setup.status).toBe(200);
  const secret = setup.body.secret as string;

  const enable = await api().post('/api/auth/mfa/enable').set(auth(token)).send({ code: generateTotp(secret) });
  expect(enable.status).toBe(200);
  expect(enable.body.enabled).toBe(true);
  return { token, secret, recoveryCodes: enable.body.recovery_codes as string[] };
}

describe('MFA (TOTP)', () => {
  it('sets up and enables MFA, exposing mfa_enabled and recovery codes', async () => {
    const email = uniqueEmail('mfa');
    const { token, recoveryCodes } = await enableMfa(email);
    expect(Array.isArray(recoveryCodes)).toBe(true);
    expect(recoveryCodes.length).toBeGreaterThanOrEqual(8);

    const me = await api().get('/api/auth/me').set(auth(token));
    expect(me.body.user.mfa_enabled).toBe(true);
  });

  it('rejects enabling with an invalid code', async () => {
    const acc = await signup('cyclist');
    await api().post('/api/auth/mfa/setup').set(auth(acc.token));
    const res = await api().post('/api/auth/mfa/enable').set(auth(acc.token)).send({ code: '000000' });
    expect(res.status).toBe(400);
  });

  it('requires a valid code at login once MFA is enabled', async () => {
    const email = uniqueEmail('mfa');
    const { secret } = await enableMfa(email);

    // Password alone is refused with an mfa_required flag.
    const noCode = await api().post('/api/auth/login').send({ email, password: TEST_PASSWORD });
    expect(noCode.status).toBe(401);
    expect(noCode.body.mfa_required).toBe(true);

    // Wrong code refused.
    const wrong = await api().post('/api/auth/login').send({ email, password: TEST_PASSWORD, code: '000000' });
    expect(wrong.status).toBe(401);

    // Valid TOTP succeeds.
    const ok = await api().post('/api/auth/login').send({ email, password: TEST_PASSWORD, code: generateTotp(secret) });
    expect(ok.status).toBe(200);
    expect(ok.body.accessToken).toBeTruthy();
    expect(ok.body.user.mfa_enabled).toBe(true);
  });

  it('accepts a recovery code once, then rejects its reuse', async () => {
    const email = uniqueEmail('mfa');
    const { recoveryCodes } = await enableMfa(email);
    const rc = recoveryCodes[0];

    const first = await api().post('/api/auth/login').send({ email, password: TEST_PASSWORD, code: rc });
    expect(first.status).toBe(200);

    const reuse = await api().post('/api/auth/login').send({ email, password: TEST_PASSWORD, code: rc });
    expect(reuse.status).toBe(401);
  });

  it('disables MFA with a valid code, restoring password-only login', async () => {
    const email = uniqueEmail('mfa');
    const { token, secret } = await enableMfa(email);

    const disable = await api().post('/api/auth/mfa/disable').set(auth(token)).send({ code: generateTotp(secret) });
    expect(disable.status).toBe(200);
    expect(disable.body.enabled).toBe(false);

    // Password-only login works again.
    const login = await api().post('/api/auth/login').send({ email, password: TEST_PASSWORD });
    expect(login.status).toBe(200);
    expect(login.body.user.mfa_enabled).toBe(false);
  });

  it('requires authentication for MFA setup', async () => {
    expect((await api().post('/api/auth/mfa/setup')).status).toBe(401);
  });
});
