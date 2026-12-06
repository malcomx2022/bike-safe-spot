import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';

/**
 * Lot D — un composant shadcn généré mais jamais importé est de la dette (et tire ses
 * dépendances npm). Chaque fichier de `components/ui` doit être importé quelque part dans `src`.
 */
const SRC = join(__dirname, '..', '..');
const UI = __dirname;

const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });

describe('components/ui', () => {
  it('ne contient aucun composant inutilisé', () => {
    const files = sources(SRC);
    const unused = readdirSync(UI)
      .filter((name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name))
      .map((name) => basename(name).replace(/\.tsx?$/, ''))
      .filter((component) => {
        const pattern = new RegExp(`(components/ui|\\.)/${component}['"]`);
        return !files.some((f) => basename(f).replace(/\.tsx?$/, '') !== component && pattern.test(readFileSync(f, 'utf8')));
      });
    expect(unused).toEqual([]);
  });
});
