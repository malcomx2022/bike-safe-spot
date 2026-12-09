import { describe, it, expect, beforeEach } from 'vitest';
import { attributionSource, captureAttribution, compactSource, SOURCE_MAX } from './attribution';

describe('attribution (lot H2)', () => {
  beforeEach(() => sessionStorage.clear());

  it('compacte source/medium/campaign, content en plus s’il tient', () => {
    expect(compactSource('?utm_source=LinkedIn&utm_medium=social&utm_campaign=2027q1-employeur-lyon')).toBe(
      'linkedin/social/2027q1-employeur-lyon',
    );
    expect(compactSource('?utm_source=qr&utm_medium=print&utm_campaign=lyon&utm_content=site-42')).toBe(
      'qr/print/lyon/site-42',
    );
  });

  it('sans UTM, rien n’est retenu et le serveur garde `landing`', () => {
    expect(compactSource('')).toBe('');
    expect(compactSource('?ref=abc&utm_content=site-42')).toBe('');
    captureAttribution('?page=2');
    expect(attributionSource()).toBeUndefined();
  });

  it('tronque à 50 caractères et n’ajoute pas un content coupé', () => {
    const campaign = '2027q1-cycliste-lyon-lancement-de-la-saison-printemps';
    const source = compactSource(`?utm_source=google&utm_medium=cpc&utm_campaign=${campaign}`);
    expect(source).toHaveLength(SOURCE_MAX);
    expect(source.startsWith('google/cpc/2027q1-cycliste')).toBe(true);
    expect(compactSource('?utm_source=qr&utm_medium=print&utm_campaign=2027q1-cycliste-lyon-lancement&utm_content=site-42-affiche-a3')).toBe(
      'qr/print/2027q1-cycliste-lyon-lancement',
    );
  });

  it('écarte une valeur hors convention (email, espace, séparateur)', () => {
    expect(
      compactSource('?utm_source=newsletter&utm_medium=email&utm_campaign=hiver&utm_content=camille%40acme.fr'),
    ).toBe('newsletter/email/hiver');
    expect(compactSource('?utm_source=camille@acme.fr&utm_medium=a b&utm_campaign=x/y')).toBe('');
  });

  it('garde le premier contact de la session', () => {
    captureAttribution('?utm_source=linkedin&utm_medium=social&utm_campaign=a');
    captureAttribution('?utm_source=google&utm_medium=cpc&utm_campaign=b');
    expect(attributionSource()).toBe('linkedin/social/a');
  });
});
