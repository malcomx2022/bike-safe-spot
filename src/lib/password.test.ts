import { describe, it, expect } from 'vitest';
import { passwordSchema, PASSWORD_MIN_LENGTH } from './password';

describe('passwordSchema', () => {
  it('accepts a compliant password', () => {
    expect(passwordSchema.safeParse('Pass1234').success).toBe(true);
  });

  it('rejects too-short passwords', () => {
    expect(passwordSchema.safeParse('Pw1a').success).toBe(false);
    expect('Passw0rd'.length).toBeGreaterThanOrEqual(PASSWORD_MIN_LENGTH);
  });

  it('requires lower, upper and digit', () => {
    expect(passwordSchema.safeParse('password1').success).toBe(false); // no uppercase
    expect(passwordSchema.safeParse('PASSWORD1').success).toBe(false); // no lowercase
    expect(passwordSchema.safeParse('Password').success).toBe(false); // no digit
  });

  it('rejects overly long passwords', () => {
    expect(passwordSchema.safeParse('Aa1' + 'x'.repeat(200)).success).toBe(false);
  });
});
