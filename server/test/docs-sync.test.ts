import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { TERMS_VERSION } from '../src/routes/auth.js';
import { SANCTIONS_TERMS_VERSION } from '../src/terms.js';

// Lot P : la documentation d'exploitation suit le code. Ces écarts n'étaient vus qu'à la relecture
// (version des CGU citée périmée, migrations absentes de la table de déploiement).
const root = resolve(__dirname, '..', '..');
const doc = (name: string) => readFileSync(resolve(root, 'docs', name), 'utf8');

describe('documentation synchronisée avec le code (Lot P)', () => {
  it('RELECTURE_JURIDIQUE cite les versions des CGU en vigueur', () => {
    const text = doc('RELECTURE_JURIDIQUE.md');
    expect(text).toContain(`\`${TERMS_VERSION}\``);
    expect(text).toContain(`\`${SANCTIONS_TERMS_VERSION}\``);
  });

  it('DEPLOIEMENT décrit chaque migration depuis les pass B2B', () => {
    const text = doc('DEPLOIEMENT.md');
    const names = readdirSync(resolve(root, 'server', 'prisma', 'migrations'))
      .filter((d) => /^\d{14}_/.test(d))
      .sort()
      .map((d) => d.replace(/^\d{14}_/, ''));
    // La table commence à `b2b_schema` : l'historique antérieur est dans le schéma initial.
    const from = names.indexOf('b2b_schema');
    expect(from).toBeGreaterThanOrEqual(0);
    const missing = names.slice(from).filter((n) => !text.includes(`| \`${n}\` |`));
    expect(missing).toEqual([]);
  });

  it('DOCUMENTATION_TECHNIQUE référence chaque route montée', () => {
    const text = doc('DOCUMENTATION_TECHNIQUE.md');
    const norm = (path: string) => path.replace(/:\w+/g, ':x').replace(/\/$/, '');
    // Lignes « | GET | `/route?query` | » ; « GET/POST/DELETE » et un segment `[/:id]` facultatif
    // décrivent plusieurs routes d'une ligne.
    const documented = new Set<string>();
    for (const [, methods, raw] of text.matchAll(/\|\s*([A-Z/]+)\s*\|\s*`([^`]+)`/g)) {
      const path = raw.split('?')[0].replace(/^\/api(?=\/)/, '');
      const variants = path.includes('[') ? [path.replace(/\[[^\]]*\]/g, ''), path.replace(/[[\]]/g, '')] : [path];
      for (const m of methods.split('/')) for (const v of variants) documented.add(`${m} ${norm(v)}`);
    }

    const app = readFileSync(resolve(root, 'server', 'src', 'app.ts'), 'utf8');
    const files = new Map<string, string>();
    for (const [, name, file] of app.matchAll(/import (\w+)(?:, \{[^}]*\})? from '\.\/routes\/(\w+)\.js'/g)) files.set(name, file);
    const missing: string[] = [];
    for (const [, prefix, name] of app.matchAll(/app\.use\('\/api(\/[\w-]+)',(?:[^)]*?,)?\s*(\w+)\)/g)) {
      const file = files.get(name);
      if (!file) continue;
      const src = readFileSync(resolve(root, 'server', 'src', 'routes', `${file}.ts`), 'utf8');
      for (const [, method, path] of src.matchAll(/router\.(get|post|patch|put|delete)\(\s*['"]([^'"]+)['"]/g)) {
        const route = `${method.toUpperCase()} ${norm(prefix + (path === '/' ? '' : path))}`;
        if (!documented.has(route)) missing.push(route);
      }
    }
    expect(files.size).toBeGreaterThan(15);
    expect(missing).toEqual([]);
  });
});
