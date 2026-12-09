# Documentation — BikeConciergerie

Index de la documentation du projet.

| Document | Contenu |
|----------|---------|
| [POINT_FONCTIONNEL.md](./POINT_FONCTIONNEL.md) | Point fonctionnel de référence : état par domaine, écarts doc/code, risques |
| [PLAN_CORRECTION.md](./PLAN_CORRECTION.md) | Correctifs livrés lot par lot (lot 1, puis A à AF) et invariants à ne pas régresser |
| [PLANNING.md](./PLANNING.md) | Feuille de route, jalons, points de contrôle après chaque lot |
| [DOCUMENTATION_TECHNIQUE.md](./DOCUMENTATION_TECHNIQUE.md) | Architecture, stack, modèle de données, **référence API** (vérifiée par `docs-sync.test.ts`), sécurité |
| [DOCUMENTATION_FONCTIONNELLE.md](./DOCUMENTATION_FONCTIONNELLE.md) | Rôles, fonctionnalités, parcours, règles métier, écrans |
| [DEPLOIEMENT.md](./DEPLOIEMENT.md) | Installation locale (Windows), mise en production (VPS Linux), mises à jour par version et retour arrière, cron externe, variables, sauvegarde et restauration, checklist |
| [THREAT_MODEL.md](./THREAT_MODEL.md) | Modèle de menace STRIDE |
| [RELECTURE_JURIDIQUE.md](./RELECTURE_JURIDIQUE.md) | Dossier de relecture juridique des CGU et de la politique de confidentialité (versions en vigueur) |
| [CARTOGRAPHIE_CORRECTIONS_POINT_8.md](./CARTOGRAPHIE_CORRECTIONS_POINT_8.md) | Historique : cartographie des corrections documentaires, juridiques, production et CI du point 8 |
| [CARTOGRAPHIE_POINT_9.md](./CARTOGRAPHIE_POINT_9.md) | Historique : cartographie du reste à faire au point 9 |
| [REDESIGN_MAP.md](./REDESIGN_MAP.md) / [REDESIGN_PACK.md](./REDESIGN_PACK.md) | Refonte de l'interface : état du code au départ et pack de prompts |

### Business & juridique

| Document | Contenu |
|----------|---------|
| [DECISIONS_JURIDIQUES.md](./business/DECISIONS_JURIDIQUES.md) | Arbitrages : annulation hôte, no-show, surcoût, pass employeur et factures |
| [PROMPT_IMPLEMENTATION_JURIDIQUE.md](./business/PROMPT_IMPLEMENTATION_JURIDIQUE.md) | Prompts Claude Code prêts à coller pour implémenter ces décisions |
| [CONFIGURATION_APPLICATION.md](./business/CONFIGURATION_APPLICATION.md) | Cible produit « Pass & Operations » (pricing, rôles, migration) |
| [PLAN_MISE_EN_OEUVRE.md](./business/PLAN_MISE_EN_OEUVRE.md) | Plan de mise en œuvre de la cible produit |
| [PROMPTS_CLAUDE_CODE.md](./business/PROMPTS_CLAUDE_CODE.md) | Pack de prompts pour les lots A/B/C |
| [PLAN_ACQUISITION_MARKETING.md](./business/PLAN_ACQUISITION_MARKETING.md) | Plan d'acquisition : inventaire des plugins Claude, méthodologie, canaux, calendrier, budget, indicateurs, conformité, prérequis produit |

Voir aussi :
- [`../CLAUDE.md`](../CLAUDE.md) — guide de contribution / conventions du dépôt.
- [`../README.md`](../README.md) — démarrage rapide.
- [`../server/README.md`](../server/README.md) — API backend.

> Les fichiers Markdown font foi. Les `.docx` présents dans ce dossier sont des exports
> **anciens** (août 2026) et ne suivent pas les lots suivants : les régénérer (section
> « Export Word » ci-dessous) avant de les transmettre.

## Export Word (optionnel)

```bash
cd docs
for f in DOCUMENTATION_TECHNIQUE DOCUMENTATION_FONCTIONNELLE PLANNING; do
  pandoc "$f.md" -o "$f.docx"
done
```
