import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { INSURANCE_MINIMUMS } from './insurance';
import { REPORT_CATEGORY_LABELS } from './contentReports';

/** Lot AL : les copies front des constantes serveur restent alignées (modifier les deux). */
const server = (file: string) => readFileSync(resolve(__dirname, '../../server/src', file), 'utf8');

describe('Lot AL — constantes partagées avec le serveur', () => {
  it('montants d’assurance exigés (D1)', () => {
    const m = server('hostCompliance.ts').match(/INSURANCE_MINIMUMS = \{([^}]+)\}/);
    expect(m).not.toBeNull();
    const values = Object.fromEntries(
      [...m![1].matchAll(/(\w+):\s*([\d_]+)/g)].map(([, k, v]) => [k, Number(v.replace(/_/g, ''))]),
    );
    expect(values).toEqual({ ...INSURANCE_MINIMUMS });
  });

  it('motifs de signalement (DSA)', () => {
    const m = server('routes/reports.ts').match(/REPORT_CATEGORIES = \[([^\]]+)\]/);
    expect(m).not.toBeNull();
    const categories = [...m![1].matchAll(/'([a-z_]+)'/g)].map(([, c]) => c);
    expect(categories).toEqual(Object.keys(REPORT_CATEGORY_LABELS));
  });
});
