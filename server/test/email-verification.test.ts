import { describe, it, expect } from 'vitest';
import { api, auth, uniqueEmail, TEST_PASSWORD } from './helpers.js';
import { sentEmails } from '../src/email.js';

function verifyTokenFor(email: string): string | null {
  const mail = [...sentEmails].reverse().find((m) => m.to === email && m.subject.startsWith('Confirmez'));
  if (!mail) return null;
  const match = mail.html.match(/verify-email\?token=([^"&\s]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

async function signupRaw(email: string) {
  return api()
    .post('/api/auth/signup')
    .send({ acceptTerms: true, email, password: TEST_PASSWORD, fullName: 'Verify User', role: 'cyclist' });
}

describe('email verification', () => {
  it('sends a verification email at signup and reports email_verified=false', async () => {
    const email = uniqueEmail('verif');
    const res = await signupRaw(email);
    expect(res.status).toBe(201);
    expect(res.body.user.email_verified).toBe(false);
    expect(verifyTokenFor(email)).toBeTruthy();
  });

  it('verifies the email with the token and flips email_verified to true', async () => {
    const email = uniqueEmail('verif');
    const res = await signupRaw(email);
    const token = res.body.accessToken as string;
    const rawToken = verifyTokenFor(email)!;

    const verify = await api().post('/api/auth/verify-email').set(auth(token)).send({ token: rawToken });
    expect(verify.status).toBe(200);

    const me = await api().get('/api/auth/me').set(auth(token));
    expect(me.body.user.email_verified).toBe(true);
  });

  it('rejects an invalid or already-used token', async () => {
    const email = uniqueEmail('verif');
    const res = await signupRaw(email);
    const token = res.body.accessToken as string;
    const rawToken = verifyTokenFor(email)!;
    const verify = (t: string) => api().post('/api/auth/verify-email').set(auth(token)).send({ token: t });

    expect((await verify(rawToken)).status).toBe(200);
    // Reusing the same token fails.
    expect((await verify(rawToken)).status).toBe(400);
    // A garbage token fails.
    expect((await verify('not-a-real-token')).status).toBe(400);
  });

  it('resends a verification email, and refuses once already verified', async () => {
    const email = uniqueEmail('verif');
    const res = await signupRaw(email);
    const token = res.body.accessToken as string;

    const resend = await api().post('/api/auth/resend-verification').set(auth(token));
    expect(resend.status).toBe(200);
    // A fresh token was emailed; it verifies.
    const rawToken = verifyTokenFor(email)!;
    expect((await api().post('/api/auth/verify-email').set(auth(token)).send({ token: rawToken })).status).toBe(200);

    // Now verified — resending is refused.
    const resendAgain = await api().post('/api/auth/resend-verification').set(auth(token));
    expect(resendAgain.status).toBe(400);
  });

  it('requires authentication to resend', async () => {
    expect((await api().post('/api/auth/resend-verification')).status).toBe(401);
  });
});
