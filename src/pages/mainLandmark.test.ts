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

  // Lot O : le test ne vérifiait que l'id des `<main>` présents — une page qui n'en
  // rendait aucun (404, inscription admin) passait.
  it('chaque page rend un <main id="contenu">', () => {
    const missing = pageFiles(PAGES)
      .filter((file) => !/<main\b[^>]*id="contenu"/.test(readFileSync(file, 'utf8')))
      .map((file) => file.slice(PAGES.length + 1));
    expect(missing).toEqual([]);
  });

  // Titre principal : `<h1>` ou `CardTitle as="h1"`. Seule exception, une page dont le
  // titre est rendu par un composant nommé ici.
  const H1_IN_COMPONENT: Record<string, string> = {
    'Index.tsx': 'HeroHome',
  };
  it('chaque page porte un titre de niveau 1', () => {
    const missing = pageFiles(PAGES)
      .filter((file) => {
        const src = readFileSync(file, 'utf8');
        if (/<h1\b|as="h1"/.test(src)) return false;
        const via = H1_IN_COMPONENT[file.slice(PAGES.length + 1)];
        return !(via && src.includes(`<${via}`));
      })
      .map((file) => file.slice(PAGES.length + 1));
    expect(missing).toEqual([]);
  });
});
