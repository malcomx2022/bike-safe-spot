import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Lot B — la CSP de index.html reçoit l'origine de l'API au build (`cspPlugin`, vite.config.ts).
// Le marqueur doit n'apparaître qu'une fois, dans `connect-src` : une copie ailleurs (un
// commentaire) serait remplacée à sa place et laisserait l'API bloquée en production.
describe('CSP de index.html', () => {
  const html = readFileSync(resolve(__dirname, '../../index.html'), 'utf8');

  it('porte un seul marqueur d’origine d’API, dans connect-src', () => {
    expect(html.split('%CSP_API_ORIGIN%')).toHaveLength(2);
    const csp = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/)?.[1] ?? '';
    expect(csp).toMatch(/connect-src [^;]*%CSP_API_ORIGIN%/);
  });

  it('n’autorise jamais localhost en dur', () => {
    const csp = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/)?.[1] ?? '';
    expect(csp).not.toContain('localhost');
  });
});
