import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

// Lot AF (F6) : les textes de l'application suivent les CGU (§ dépassement, `Terms.tsx`) : le
// dépassement se règle à part, avec son propre reçu, et n'est jamais ajouté au montant de la
// réservation. Les CGU elles-mêmes ne sont pas visées (relecture juridique à part).

const root = process.cwd();
function files(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...files(path));
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path);
  }
  return out;
}

const ADDED_TO_BOOKING = /s['’]ajoute (à celui|au montant)/i;

describe('Lot AF (F6) : le dépassement ne s’ajoute pas à la réservation', () => {
  it('aucun écran ne dit que le dépassement s’ajoute au montant payé', () => {
    const offenders = files(join(root, 'src'))
      .filter((f) => !f.endsWith('Terms.tsx'))
      .filter((f) => ADDED_TO_BOOKING.test(readFileSync(f, 'utf8')))
      .map((f) => relative(root, f));
    expect(offenders).toEqual([]);
  });
});
