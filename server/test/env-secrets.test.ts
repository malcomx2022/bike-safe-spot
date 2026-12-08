import { describe, it, expect, vi, afterEach } from 'vitest';
import { assertProductionSecrets, assertProductionPayments } from '../src/env.js';

const strongA = 'a'.repeat(40);
const strongB = 'b'.repeat(40);
const strongC = 'c'.repeat(40);

describe('assertProductionSecrets (S2)', () => {
  it('is a no-op outside production', () => {
    expect(() =>
      assertProductionSecrets({ nodeEnv: 'development', jwtAccessSecret: 'change-me', jwtRefreshSecret: 'x' }),
    ).not.toThrow();
  });

  it('rejects short or placeholder secrets in production', () => {
    expect(() =>
      assertProductionSecrets({ nodeEnv: 'production', jwtAccessSecret: 'short', jwtRefreshSecret: strongB, accessSecret: strongC }),
    ).toThrow(/too weak/);
    expect(() =>
      assertProductionSecrets({
        nodeEnv: 'production',
        jwtAccessSecret: 'change-me-access-secret-but-long-enough-xx',
        jwtRefreshSecret: strongB,
        accessSecret: strongC,
      }),
    ).toThrow(/too weak/);
  });

  it('rejects identical access and refresh secrets in production', () => {
    expect(() =>
      assertProductionSecrets({ nodeEnv: 'production', jwtAccessSecret: strongA, jwtRefreshSecret: strongA, accessSecret: strongC }),
    ).toThrow(/must differ/);
  });

  it('requires a strong ACCESS_SECRET in production (lot L)', () => {
    const jwt = { nodeEnv: 'production', jwtAccessSecret: strongA, jwtRefreshSecret: strongB };
    expect(() => assertProductionSecrets({ ...jwt, accessSecret: 'change-me' })).toThrow(/ACCESS_SECRET is too weak/);
    expect(() => assertProductionSecrets({ ...jwt, accessSecret: '' })).toThrow(/ACCESS_SECRET is required/);
    expect(() => assertProductionSecrets(jwt)).toThrow(/ACCESS_SECRET is required/);
    // Reprise d'un déploiement qui a déjà distribué des QR : même valeur que JWT_ACCESS_SECRET admise.
    expect(() => assertProductionSecrets({ ...jwt, accessSecret: strongA })).not.toThrow();
  });

  it('accepts strong, distinct secrets in production', () => {
    expect(() =>
      assertProductionSecrets({ nodeEnv: 'production', jwtAccessSecret: strongA, jwtRefreshSecret: strongB, accessSecret: strongC }),
    ).not.toThrow();
  });
});

describe('assertProductionPayments (P0 — no silent mock in production)', () => {
  it('is a no-op outside production', () => {
    expect(() =>
      assertProductionPayments({ nodeEnv: 'development', stripeSecretKey: '', allowMockPayments: false }),
    ).not.toThrow();
  });

  it('refuses production without a Stripe key', () => {
    expect(() =>
      assertProductionPayments({ nodeEnv: 'production', stripeSecretKey: '', allowMockPayments: false }),
    ).toThrow(/STRIPE_SECRET_KEY is required/);
  });

  it('accepts a configured key with its webhook secret, or the explicit mock opt-in', () => {
    expect(() =>
      assertProductionPayments({
        nodeEnv: 'production',
        stripeSecretKey: 'sk_live_x',
        allowMockPayments: false,
        stripeWebhookSecret: 'whsec_abc',
      }),
    ).not.toThrow();
    expect(() =>
      assertProductionPayments({ nodeEnv: 'production', stripeSecretKey: '', allowMockPayments: true }),
    ).not.toThrow();
  });

  it('refuses a Stripe key without a valid webhook signing secret', () => {
    for (const stripeWebhookSecret of [undefined, '', 'sk_live_pasted_by_mistake']) {
      expect(() =>
        assertProductionPayments({ nodeEnv: 'production', stripeSecretKey: 'sk_live_x', allowMockPayments: false, stripeWebhookSecret }),
      ).toThrow(/STRIPE_WEBHOOK_SECRET is required/);
    }
    // Hors production, le webhook sans secret reste en mode simulé (dev, tests).
    expect(() =>
      assertProductionPayments({ nodeEnv: 'development', stripeSecretKey: 'sk_test_x', allowMockPayments: false }),
    ).not.toThrow();
  });
});

describe('adminSignupEnabled parsing', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  const load = async (nodeEnv: string) => {
    vi.stubEnv('NODE_ENV', nodeEnv);
    // Importing env.js runs the production guards at module load — give them a
    // valid configuration so the production cases exercise the flag, not the guards.
    vi.stubEnv('JWT_ACCESS_SECRET', strongA);
    vi.stubEnv('JWT_REFRESH_SECRET', strongB);
    vi.stubEnv('ACCESS_SECRET', strongC);
    // Lot AA : une clé de test est refusée en production.
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_live_dummy');
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', 'whsec_dummy');
    vi.stubEnv('RESEND_API_KEY', 're_dummy');
    vi.stubEnv('EMAIL_FROM', 'BikeConciergerie <noreply@example.org>');
    vi.stubEnv('CORS_ORIGIN', 'https://app.example.org');
    vi.stubEnv('APP_URL', 'https://app.example.org');
    // Lot R : inscription admin ouverte en production ⇒ code fort exigé au démarrage.
    vi.stubEnv('ADMIN_SIGNUP_CODE', strongC + 'admin');
    vi.resetModules();
    return (await import('../src/env.js')).env.adminSignupEnabled;
  };

  // .env.example ships ADMIN_SIGNUP_ENABLED="" — an empty value must read as "not set"
  // and fall back to the per-environment default, not silently disable dev/test signup.
  it('treats an empty value as unset', async () => {
    vi.stubEnv('ADMIN_SIGNUP_ENABLED', '');
    expect(await load('development')).toBe(true);
    expect(await load('production')).toBe(false);
  });

  it('honours an explicit value over the default', async () => {
    vi.stubEnv('ADMIN_SIGNUP_ENABLED', 'true');
    expect(await load('production')).toBe(true);

    vi.stubEnv('ADMIN_SIGNUP_ENABLED', 'false');
    expect(await load('development')).toBe(false);
  });
});
