# Documentation — BikeConciergerie

Index de la documentation du projet.

| Document | Contenu |
|----------|---------|
| [PLANNING.md](./PLANNING.md) | Feuille de route, jalons et priorités |
| [DOCUMENTATION_TECHNIQUE.md](./DOCUMENTATION_TECHNIQUE.md) | Architecture, stack, modèle de données, référence API, sécurité |
| [DOCUMENTATION_FONCTIONNELLE.md](./DOCUMENTATION_FONCTIONNELLE.md) | Rôles, fonctionnalités, parcours, règles métier, écrans |
| [CARTOGRAPHIE_CORRECTIONS_POINT_8.md](./CARTOGRAPHIE_CORRECTIONS_POINT_8.md) | Cartographie préalable des corrections documentaires, juridiques, production et CI du point 8 |
| [CARTOGRAPHIE_POINT_9.md](./CARTOGRAPHIE_POINT_9.md) | Cartographie opérationnelle du reste à faire, des recettes et du go/no-go de production |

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
