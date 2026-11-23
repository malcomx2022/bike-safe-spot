import { describe, it, expect } from 'vitest';
import { api, uniqueEmail, TEST_PASSWORD, refreshCookie } from './helpers.js';
import { sentEmails } from '../src/email.js';

/** Pulls the reset token out of the most recent email sent to `email`. */
function resetTokenFor(email: string): string | null {
  const mail = [...sentEmails].reverse().find((m) => m.to === email);
  if (!mail) return null;
  const match = mail.html.match(/reset-password\?token=([^"&\s]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

async function createUser(email: string) {
  return api()
    .post('/api/auth/signup')
    .send({ acceptTerms: true, email, password: TEST_PASSWORD, fullName: 'Reset User', role: 'cyclist' });
}

describe('password reset (forgot password)', () => {
  it('emails a reset link and lets the user set a new password', async () => {
    const email = uniqueEmail('reset');
    await createUser(email);

    const forgot = await api().post('/api/auth/forgot-password').send({ email });
    expect(forgot.status).toBe(200);
    const token = resetTokenFor(email);
    expect(token).toBeTruthy();

    const reset = await api()
      .post('/api/auth/reset-password')
      .send({ token, newPassword: 'Brandnew1Pass' });
    expect(reset.status).toBe(200);

    // Old password no longer works; the new one does.
    expect((await api().post('/api/auth/login').send({ email, password: TEST_PASSWORD })).status).toBe(401);
    expect((await api().post('/api/auth/login').send({ email, password: 'Brandnew1Pass' })).status).toBe(200);
  });

  it('does not reveal whether an email exists (always 200, no email for unknown)', async () => {
    const ghost = uniqueEmail('ghost');
    const res = await api().post('/api/auth/forgot-password').send({ email: ghost });
    expect(res.status).toBe(200);
    // No reset email is emitted for an unregistered address.
    expect(sentEmails.some((m) => m.to === ghost)).toBe(false);
  });

  it('rejects an invalid or already-used token', async () => {
    const email = uniqueEmail('reset2');
    await createUser(email);
    await api().post('/api/auth/forgot-password').send({ email });
    const token = resetTokenFor(email)!;

    // First use succeeds...
    expect((await api().post('/api/auth/reset-password').send({ token, newPassword: 'Another1Pass' })).status).toBe(200);
    // ...reusing the same token fails.
    expect((await api().post('/api/auth/reset-password').send({ token, newPassword: 'Yetagain1Pass' })).status).toBe(400);
    // A garbage token fails.
    expect((await api().post('/api/auth/reset-password').send({ token: 'not-a-real-token', newPassword: 'Yetagain1Pass' })).status).toBe(400);
  });

  it('enforces the password policy on the new password', async () => {
    const email = uniqueEmail('reset3');
    await createUser(email);
    await api().post('/api/auth/forgot-password').send({ email });
    const token = resetTokenFor(email)!;
    const res = await api().post('/api/auth/reset-password').send({ token, newPassword: 'weak' });
    expect(res.status).toBe(400);
  });

  it('revokes existing sessions after a reset', async () => {
    const email = uniqueEmail('reset4');
    const signupRes = await createUser(email);
    const oldRefresh = refreshCookie(signupRes);

    await api().post('/api/auth/forgot-password').send({ email });
    const token = resetTokenFor(email)!;
    await api().post('/api/auth/reset-password').send({ token, newPassword: 'Freshpw1Pass' });

    // The refresh token issued before the reset is now revoked.
    const refresh = await api().post('/api/auth/refresh').set('Cookie', oldRefresh).send({});
    expect(refresh.status).toBe(401);
  });
});
