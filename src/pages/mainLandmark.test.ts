import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

// Lot C — accessibilité : chaque page rend son contenu dans `<main id="contenu">`, cible du
// lien d'évitement « Aller au contenu » (`Navigation.tsx`). Une nouvelle page qui l'oublie
// fait échouer ce test.
const PAGES = resolve(__dirname);

function pageFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return pageFiles(path);
    return name.endsWith('.tsx') && !name.includes('.test.') ? [path] : [];
  });
}

describe('repère <main> des pages', () => {
  it('chaque <main> porte id="contenu"', () => {
    const missing = pageFiles(PAGES).flatMap((file) =>
      (readFileSync(file, 'utf8').match(/<main\b[^>]*>/g) ?? [])
        .filter((tag) => !tag.includes('id="contenu"'))
        .map((tag) => `${file.slice(PAGES.length + 1)} : ${tag}`),
    );
    expect(missing).toEqual([]);
  });
});
