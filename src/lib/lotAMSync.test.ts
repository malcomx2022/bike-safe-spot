import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { WITHDRAWAL_DAYS, withdrawalSplit } from './passWithdrawal';
import { withdrawalSplit as serverSplit, WITHDRAWAL_DAYS as SERVER_DAYS } from '../../server/src/passWithdrawalRules';

/** Lot AM : la copie front du calcul de rétractation reste celle du serveur (modifier les deux). */
describe('Lot AM — rétractation partagée avec le serveur', () => {
  it('même délai de 14 jours', () => {
    expect(WITHDRAWAL_DAYS).toBe(SERVER_DAYS);
    expect(WITHDRAWAL_DAYS).toBe(14);
  });

  it('même prorata sur une grille de cas', () => {
    const start = new Date('2026-03-01T08:00:00Z');
    for (const [days, total, acquired] of [
      [30, 24.9, 24.9],
      [365, 249, 249],
      [31, 30, 12],
    ] as const) {
      const end = new Date(start.getTime() + days * 86_400_000);
      for (const elapsed of [-1, 0, 0.001, 0.5, 1, 2.5, 13.99, 14, 29.9, 400]) {
        for (const owesElapsed of [true, false]) {
          const p = { total, acquired, periodStart: start, periodEnd: end, at: new Date(start.getTime() + elapsed * 86_400_000), owesElapsed };
          expect(withdrawalSplit(p)).toEqual(serverSplit(p));
        }
      }
    }
  });

  it('le fichier serveur reste sans dépendance (lu par le sérialiseur et ce test)', () => {
    const src = readFileSync(resolve(__dirname, '../../server/src/passWithdrawalRules.ts'), 'utf8');
    expect(src).not.toMatch(/^import /m);
  });
});
