import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { api, signup, auth, uniqueEmail, TEST_PASSWORD } from './helpers.js';
import { sentEmails } from '../src/email.js';
import { env, parseTrustProxy } from '../src/env.js';

const RESET_SUBJECT = 'Réinitialisation de votre mot de passe BikeConciergerie';
const VERIFY_SUBJECT = 'Confirmez votre adresse email BikeConciergerie';

const countTo = (email: string, subject: string) =>
  sentEmails.filter((m) => m.to === email && m.subject === subject).length;

describe('D1 — TRUST_PROXY parsing', () => {
  it('defaults to a single hop when unset/blank', () => {
    expect(parseTrustProxy(undefined)).toBe(1);
    expect(parseTrustProxy('')).toBe(1);
    expect(parseTrustProxy('   ')).toBe(1);
  });

  it('parses booleans, hop counts and passes IP lists through', () => {
    expect(parseTrustProxy('true')).toBe(true);
    expect(parseTrustProxy('FALSE')).toBe(false);
    expect(parseTrustProxy('2')).toBe(2);
    expect(parseTrustProxy('0')).toBe(0);
    expect(parseTrustProxy('10.0.0.0/8, 127.0.0.1')).toBe('10.0.0.0/8, 127.0.0.1');
    expect(parseTrustProxy('loopback')).toBe('loopback');
  });
});

describe('D2 — password-reset email throttling', () => {
  const cooldown = env.emailResendCooldownMs;
  afterEach(() => {
    env.emailResendCooldownMs = cooldown;
  });

  it('sends only one reset email within the cooldown, another after it', async () => {
    const email = uniqueEmail('reset');
    await api().post('/api/auth/signup').send({ acceptTerms: true, email, password: TEST_PASSWORD, fullName: 'Reset User', role: 'cyclist' });

    env.emailResendCooldownMs = 60_000;
    await api().post('/api/auth/forgot-password').send({ email });
    await api().post('/api/auth/forgot-password').send({ email });
    expect(countTo(email, RESET_SUBJECT)).toBe(1); // second request throttled

    env.emailResendCooldownMs = 0; // cooldown elapsed
    await api().post('/api/auth/forgot-password').send({ email });
    expect(countTo(email, RESET_SUBJECT)).toBe(2);
  });

  it('still returns a generic 200 when throttled (no enumeration signal)', async () => {
    const email = uniqueEmail('reset');
    await api().post('/api/auth/signup').send({ acceptTerms: true, email, password: TEST_PASSWORD, fullName: 'Reset User', role: 'cyclist' });
    env.emailResendCooldownMs = 60_000;
    await api().post('/api/auth/forgot-password').send({ email });
    const res = await api().post('/api/auth/forgot-password').send({ email });
    expect(res.status).toBe(200);
  });
});

describe('D2 — email-verification resend throttling', () => {
  const cooldown = env.emailResendCooldownMs;
  beforeEach(() => {
    env.emailResendCooldownMs = 60_000;
  });
  afterEach(() => {
    env.emailResendCooldownMs = cooldown;
  });

  it('throttles resend within the cooldown, allows it after', async () => {
    // Signup already sends one verification email.
    const acc = await signup('cyclist');
    expect(countTo(acc.email, VERIFY_SUBJECT)).toBe(1);

    await api().post('/api/auth/resend-verification').set(auth(acc.token)).send({});
    expect(countTo(acc.email, VERIFY_SUBJECT)).toBe(1); // throttled

    env.emailResendCooldownMs = 0;
    await api().post('/api/auth/resend-verification').set(auth(acc.token)).send({});
    expect(countTo(acc.email, VERIFY_SUBJECT)).toBe(2);
  });
});
