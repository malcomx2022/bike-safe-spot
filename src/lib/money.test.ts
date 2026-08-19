import { describe, it, expect } from 'vitest';
import { formatMoney } from './money';

// Intl insère une espace insécable (étroite ou non) avant le symbole monétaire.
const normalize = (s: string) => s.replace(/[\u202f\u00a0]/g, ' ');

describe('formatMoney', () => {
  it('formats amounts with two decimals and the euro symbol', () => {
    expect(normalize(formatMoney(4))).toBe('4,00 €');
    expect(normalize(formatMoney(12.5))).toBe('12,50 €');
  });

  it('accepts the string amounts the API may return', () => {
    expect(normalize(formatMoney('7.25'))).toBe('7,25 €');
  });

  it('degrades gracefully instead of printing NaN', () => {
    expect(formatMoney(Number.NaN)).toBe('—');
    expect(formatMoney('pas un nombre')).toBe('—');
  });
});
