import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  AUDIT_ACTIONS,
  AUDIT_GROUPS,
  AUDIT_TARGET_TYPES,
  actionsInGroup,
  auditAction,
  summarizeMetadata,
} from './auditActions';

/**
 * Le sélecteur de `/admin/audit` n'est construit qu'à partir d'`AUDIT_ACTIONS` :
 * une action absente de la table devient introuvable au filtre, en silence. Dix
 * l'étaient — dont sept ajoutées au journal par des revues précédentes sans que
 * cette page suive. Ce test lit l'union du serveur pour que l'écart casse la CI
 * plutôt que de se creuser sans bruit.
 */
function serverDeclaredActions(): string[] {
  const source = readFileSync(resolve(__dirname, '../../server/src/audit.ts'), 'utf8');
  const union = source.slice(
    source.indexOf('export type AuditAction ='),
    source.indexOf('export interface AuditInput'),
  );
  return [...union.matchAll(/'([a-z0-9_]+\.[a-z0-9_.]+)'/g)].map((m) => m[1]);
}

function serverDeclaredTargetTypes(): string[] {
  const source = readFileSync(resolve(__dirname, '../../server/src/audit.ts'), 'utf8');
  const block = source.slice(source.indexOf('targetType:'), source.indexOf('targetId?:'));
  return [...block.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
}

describe('audit action labels', () => {
  it('couvre toutes les actions déclarées par le serveur', () => {
    const missing = serverDeclaredActions().filter((a) => !(a in AUDIT_ACTIONS));
    expect(missing, `Actions sans libellé — elles seraient absentes du filtre : ${missing.join(', ')}`).toEqual([]);
  });

  it("ne déclare pas de libellé pour une action que le serveur n'écrit jamais", () => {
    const declared = new Set(serverDeclaredActions());
    const stale = Object.keys(AUDIT_ACTIONS).filter((a) => !declared.has(a));
    expect(stale, `Libellés orphelins : ${stale.join(', ')}`).toEqual([]);
  });

  it('couvre tous les types de cible du serveur', () => {
    const missing = serverDeclaredTargetTypes().filter((t) => !(t in AUDIT_TARGET_TYPES));
    expect(missing, `Types de cible sans libellé : ${missing.join(', ')}`).toEqual([]);
  });

  it('replie sur la clé technique pour une action inconnue', () => {
    // Le repli n'apparaît jamais dans le sélecteur (construit depuis la table) :
    // seuls le libellé et la couleur comptent pour une ligne du journal.
    expect(auditAction('quelque.chose.de.neuf')).toMatchObject({
      label: 'quelque.chose.de.neuf',
      variant: 'outline',
    });
  });

  it('range chaque action dans une famille connue du sélecteur', () => {
    // Une famille inconnue ferait disparaître l'action du menu groupé, sans
    // que le test de complétude ci-dessus s'en aperçoive.
    const strays = Object.entries(AUDIT_ACTIONS)
      .filter(([, a]) => !AUDIT_GROUPS.includes(a.group))
      .map(([key]) => key);
    expect(strays, `Actions hors famille : ${strays.join(', ')}`).toEqual([]);
    expect(AUDIT_GROUPS.every((g) => actionsInGroup(g).length > 0)).toBe(true);
  });
});

describe('summarizeMetadata', () => {
  it('conserve les métadonnées en tableau, que l’ancien résumé jetait', () => {
    const text = summarizeMetadata({
      created: 2,
      payout_ids: ['bdb87325-1f19-4bf4', '0a1b2c3d-4e5f-6789'],
    });
    expect(text).toContain('lots : bdb87325, 0a1b2c3d');
    expect(text).toContain('créés : 2');
  });

  it('résume un objet imbriqué de façon lisible', () => {
    // `commission.rate_change` consigne `from`/`to` comme objets ; l'ancien
    // résumé les affichait en JSON brut.
    const text = summarizeMetadata({ from: { rate: 0.11, fixed_fee: 0.5 }, to: { rate: 0.18 } });
    expect(text).toBe('avant : rate 0.11, fixed_fee 0.5 · après : rate 0.18');
  });

  it('tronque une longue liste en annonçant le reste', () => {
    const text = summarizeMetadata({ commission_ids: ['a', 'b', 'c', 'd', 'e'] });
    expect(text).toBe('commissions : a, b, c +2');
  });

  it('traduit les booléens et ignore les valeurs vides', () => {
    expect(summarizeMetadata({ auto_process: false, reason: '', motif: null })).toBe(
      'versement immédiat : non',
    );
  });

  it('rend une chaîne vide sans métadonnées', () => {
    expect(summarizeMetadata(null)).toBe('');
  });
});
