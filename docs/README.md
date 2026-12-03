# Documentation — BikeConciergerie

Index de la documentation du projet.

| Document | Contenu |
|----------|---------|
| [POINT_FONCTIONNEL.md](./POINT_FONCTIONNEL.md) | Point fonctionnel de référence : état par domaine, écarts doc/code, risques |
| [PLAN_CORRECTION.md](./PLAN_CORRECTION.md) | Correctifs livrés (lot 1) et restant à faire, invariants associés |
| [PLANNING.md](./PLANNING.md) | Feuille de route, jalons et priorités |
| [DOCUMENTATION_TECHNIQUE.md](./DOCUMENTATION_TECHNIQUE.md) | Architecture, stack, modèle de données, référence API, sécurité |
| [DOCUMENTATION_FONCTIONNELLE.md](./DOCUMENTATION_FONCTIONNELLE.md) | Rôles, fonctionnalités, parcours, règles métier, écrans |
| [CARTOGRAPHIE_CORRECTIONS_POINT_8.md](./CARTOGRAPHIE_CORRECTIONS_POINT_8.md) | Cartographie préalable des corrections documentaires, juridiques, production et CI du point 8 |

### Business & juridique

| Document | Contenu |
|----------|---------|
| [DECISIONS_JURIDIQUES.md](./business/DECISIONS_JURIDIQUES.md) | Arbitrages : annulation hôte, no-show, surcoût, pass employeur et factures |
| [PROMPT_IMPLEMENTATION_JURIDIQUE.md](./business/PROMPT_IMPLEMENTATION_JURIDIQUE.md) | Prompts Claude Code prêts à coller pour implémenter ces décisions |
| [CONFIGURATION_APPLICATION.md](./business/CONFIGURATION_APPLICATION.md) | Cible produit « Pass & Operations » (pricing, rôles, migration) |
| [PROMPTS_CLAUDE_CODE.md](./business/PROMPTS_CLAUDE_CODE.md) | Pack de prompts pour les lots A/B/C |

Voir aussi :
- [`../CLAUDE.md`](../CLAUDE.md) — guide de contribution / conventions du dépôt.
- [`../README.md`](../README.md) — démarrage rapide.
- [`../server/README.md`](../server/README.md) — API backend.

> Les fichiers sont au format Markdown (versionnés, rendus sur GitHub). Des versions
> Word `.docx` peuvent être générées via `pandoc` (voir la section « Export Word »
> ci-dessous) si des documents bureautiques sont requis.

## Export Word (optionnel)

```bash
cd docs
for f in DOCUMENTATION_TECHNIQUE DOCUMENTATION_FONCTIONNELLE PLANNING; do
  pandoc "$f.md" -o "$f.docx"
done
```
