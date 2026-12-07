import { describe, it, expect } from 'vitest';
import { api, auth, signup, uniqueEmail, TEST_PASSWORD, markEmailVerified } from './helpers.js';
import { generateTotp } from '../src/auth/totp.js';
import { prisma } from '../src/prisma.js';
import { env } from '../src/env.js';

/** Code du pas suivant : l'activation a consommé le pas courant (anti-rejeu, P1-16). */
const nextCode = (secret: string) => generateTotp(secret, Date.now() + 30_000);

/** Signs up a user and fully enables MFA; returns tokens, secret and recovery codes. */
async function enableMfa(email: string) {
  const signupRes = await api()
    .post('/api/auth/signup')
    .send({ acceptTerms: true, email, password: TEST_PASSWORD, fullName: 'MFA User', role: 'cyclist' });
  const token = signupRes.body.accessToken as string;
  await markEmailVerified(email);

  const setup = await api().post('/api/auth/mfa/setup').set(auth(token));
  expect(setup.status).toBe(200);
  const secret = setup.body.secret as string;

  // Instant du code d'activation, gardé pour retrouver ce pas même si une frontière de 30 s
  // tombe pendant le test (recalculer « le code du moment » donnerait alors le pas suivant).
  const at = Date.now();
  const enable = await api()
    .post('/api/auth/mfa/enable')
    .set(auth(token))
    .send({ code: generateTotp(secret, at), password: TEST_PASSWORD });
  expect(enable.status).toBe(200);
  expect(enable.body.enabled).toBe(true);
  return { token, secret, at, recoveryCodes: enable.body.recovery_codes as string[] };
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
    await markEmailVerified(acc.email);
    await api().post('/api/auth/mfa/setup').set(auth(acc.token));
    const res = await api()
      .post('/api/auth/mfa/enable')
      .set(auth(acc.token))
      .send({ code: '000000', password: TEST_PASSWORD });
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
    const ok = await api().post('/api/auth/login').send({ email, password: TEST_PASSWORD, code: nextCode(secret) });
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

    const disable = await api()
      .post('/api/auth/mfa/disable')
      .set(auth(token))
      .send({ code: nextCode(secret), password: TEST_PASSWORD });
    expect(disable.status).toBe(200);
    expect(disable.body.enabled).toBe(false);

    // Password-only login works again.
    const login = await api().post('/api/auth/login').send({ email, password: TEST_PASSWORD });
    expect(login.status).toBe(200);
    expect(login.body.user.mfa_enabled).toBe(false);
  });

  // ---- P1-16 : durcissement ----

  it('refuses a TOTP code that was already used, and any older one', async () => {
    const email = uniqueEmail('mfa');
    const { secret, at } = await enableMfa(email);
    const login = (code: string) => api().post('/api/auth/login').send({ email, password: TEST_PASSWORD, code });

    // Le code qui a servi à l'activation ne rouvre pas une session.
    expect((await login(generateTotp(secret, at))).status).toBe(401);
    const code = generateTotp(secret, at + 30_000);
    expect((await login(code)).status).toBe(200);
    // Rejeu du même code, puis d'un code plus ancien encore dans la fenêtre de tolérance.
    expect((await login(code)).status).toBe(401);
    expect((await login(generateTotp(secret, at))).status).toBe(401);
  });

  it('lets only one of two simultaneous logins through with the same code', async () => {
    const email = uniqueEmail('mfa');
    const { secret } = await enableMfa(email);
    const body = { email, password: TEST_PASSWORD, code: nextCode(secret) };
    const results = await Promise.all([api().post('/api/auth/login').send(body), api().post('/api/auth/login').send(body)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
  });

  it('counts wrong second factors towards the account lockout', async () => {
    const email = uniqueEmail('mfa');
    const { secret } = await enableMfa(email);
    const login = (code?: string) => api().post('/api/auth/login').send({ email, password: TEST_PASSWORD, code });

    // Demander le code sans en fournir n'est pas un échec.
    expect((await login()).body.mfa_required).toBe(true);
    for (let i = 0; i < env.authMaxFailedAttempts; i++) expect((await login('000000')).status).toBe(401);

    // Verrouillé : même le bon mot de passe et un bon code ne passent plus.
    expect((await login(nextCode(secret))).status).toBe(423);
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(user.lockedUntil!.getTime()).toBeGreaterThan(Date.now());
  });

  it('requires the account password to enable and to disable MFA', async () => {
    const acc = await signup('cyclist');
    await markEmailVerified(acc.email);
    const setup = await api().post('/api/auth/mfa/setup').set(auth(acc.token));
    const secret = setup.body.secret as string;
    const enable = (body: object) => api().post('/api/auth/mfa/enable').set(auth(acc.token)).send(body);
    const disable = (body: object) => api().post('/api/auth/mfa/disable').set(auth(acc.token)).send(body);

    expect((await enable({ code: generateTotp(secret) })).status).toBe(400); // mot de passe absent
    const wrong = await enable({ code: generateTotp(secret), password: 'Mauvais123' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error).toMatch(/Mot de passe/);
    // Le code n'a pas été consommé par ces refus : il active toujours.
    expect((await enable({ code: generateTotp(secret), password: TEST_PASSWORD })).status).toBe(200);

    expect((await disable({ code: nextCode(secret), password: 'Mauvais123' })).status).toBe(400);
    expect((await api().get('/api/auth/me').set(auth(acc.token))).body.user.mfa_enabled).toBe(true);
    expect((await disable({ code: nextCode(secret), password: TEST_PASSWORD })).status).toBe(200);
  });

  it('signs the other devices out when MFA is enabled or disabled, keeping this one', async () => {
    const email = uniqueEmail('mfa');
    const signupRes = await api()
      .post('/api/auth/signup')
      .send({ acceptTerms: true, email, password: TEST_PASSWORD, fullName: 'MFA User', role: 'cyclist' });
    const token = signupRes.body.accessToken as string;
    await markEmailVerified(email);
    const cookieOf = (res: { headers: Record<string, unknown> }) =>
      (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('bsc_refresh='))!.split(';')[0];
    const refresh = (cookie: string) => api().post('/api/auth/refresh').set('Cookie', cookie).send({});

    // Un second appareil ouvre sa propre session.
    const other = cookieOf(await api().post('/api/auth/login').send({ email, password: TEST_PASSWORD }));

    const setup = await api().post('/api/auth/mfa/setup').set(auth(token));
    const secret = setup.body.secret as string;
    const enabled = await api()
      .post('/api/auth/mfa/enable')
      .set(auth(token))
      .send({ code: generateTotp(secret), password: TEST_PASSWORD });
    expect(enabled.status).toBe(200);

    // L'autre appareil est déconnecté ; celui-ci a reçu un cookie neuf qui fonctionne.
    expect((await refresh(other)).status).toBe(401);
    const mine = await refresh(cookieOf(enabled));
    expect(mine.status).toBe(200);

    const other2 = cookieOf(await api().post('/api/auth/login').send({ email, password: TEST_PASSWORD, code: nextCode(secret) }));
    const disabled = await api()
      .post('/api/auth/mfa/disable')
      .set(auth(token))
      .send({ code: enabled.body.recovery_codes[0], password: TEST_PASSWORD }); // le pas TOTP suivant vient de servir
    expect(disabled.status).toBe(200);
    expect((await refresh(other2)).status).toBe(401);
    expect((await refresh(cookieOf(disabled))).status).toBe(200);
  });

  it('requires authentication for MFA setup', async () => {
    expect((await api().post('/api/auth/mfa/setup')).status).toBe(401);
  });
});
