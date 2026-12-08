import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import './zodLocale';

describe('zodLocale (lot U)', () => {
  it('donne en français les messages par défaut des schémas', () => {
    const tooLong = z.string().max(3).safeParse('abcdef');
    expect(tooLong.success).toBe(false);
    expect(tooLong.error?.issues[0].message).toMatch(/^Trop grand/);
    expect(z.uuid().safeParse('x').error?.issues[0].message).toBe('UUID invalide');
  });
});
