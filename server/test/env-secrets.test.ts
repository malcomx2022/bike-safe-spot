import { describe, it, expect } from 'vitest';
import { assertProductionSecrets } from '../src/env.js';

const strongA = 'a'.repeat(40);
const strongB = 'b'.repeat(40);

describe('assertProductionSecrets (S2)', () => {
  it('is a no-op outside production', () => {
    expect(() =>
      assertProductionSecrets({ nodeEnv: 'development', jwtAccessSecret: 'change-me', jwtRefreshSecret: 'x' }),
    ).not.toThrow();
  });

  it('rejects short or placeholder secrets in production', () => {
    expect(() =>
      assertProductionSecrets({ nodeEnv: 'production', jwtAccessSecret: 'short', jwtRefreshSecret: strongB }),
    ).toThrow(/too weak/);
    expect(() =>
      assertProductionSecrets({
        nodeEnv: 'production',
        jwtAccessSecret: 'change-me-access-secret-but-long-enough-xx',
        jwtRefreshSecret: strongB,
      }),
    ).toThrow(/too weak/);
  });

  it('rejects identical access and refresh secrets in production', () => {
    expect(() =>
      assertProductionSecrets({ nodeEnv: 'production', jwtAccessSecret: strongA, jwtRefreshSecret: strongA }),
    ).toThrow(/must differ/);
  });

  it('accepts strong, distinct secrets in production', () => {
    expect(() =>
      assertProductionSecrets({ nodeEnv: 'production', jwtAccessSecret: strongA, jwtRefreshSecret: strongB }),
    ).not.toThrow();
  });
});
