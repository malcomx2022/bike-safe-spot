# Cartographie préalable — corrections du point 8

Date de cadrage : 2026-09-18  
Statut : **prête pour arbitrage, aucune correction fonctionnelle incluse dans ce lot**

## 1. Objet

Cette cartographie transforme les cinq constats du point 8 du bilan fonctionnel en
lots implémentables et vérifiables :

1. documentation générale partiellement obsolète ;
2. documentation fonctionnelle datée ;
3. validation juridique obligatoire avant production ;
4. configuration et contrôle des services externes de production ;
5. validation CI à rétablir et à rendre observable.

Le présent document est volontairement livré **avant** les corrections. Il fixe le
périmètre, les sources de vérité, les dépendances et les critères d'acceptation afin
d'éviter de mélanger des corrections documentaires, des décisions produit/juridiques
et du durcissement applicatif.

## 2. Sources de vérité retenues

En cas de contradiction pendant l'implémentation, l'ordre de priorité sera :

1. code, migrations et tests exécutables ;
2. `CLAUDE.md` pour les invariants d'architecture et de sécurité ;
3. `REDESIGN_MAP.md` pour l'inventaire des écrans ;
4. `PLANNING.md` pour l'état des livraisons ;
5. documentation technique et fonctionnelle ;
6. README de démarrage.

Les migrations sous `supabase/` restent historiques. Le schéma Prisma et les
migrations de `server/prisma/` font autorité.

## 3. Carte des écarts

| ID | Constat vérifié | Fichiers concernés | Nature | Priorité |
|---|---|---|---|---|
| D1 | Le démarrage racine recommande encore `prisma db push`, alors que les migrations versionnées sont obligatoires. | `README.md` | Documentation | P0 |
| D2 | Le tableau racine réduit le paiement au mock et annonce les bordereaux PDF « à venir », alors que Stripe réel, les webhooks, Stripe Connect et les bordereaux sont présents. | `README.md`, `server/src/routes/payments.ts`, `server/src/routes/payouts.ts`, `server/src/pdf.ts` | Documentation | P0 |
| D3 | Mobile Money est annoncé « prévu » sans apparaître dans le backlog de référence. | `README.md`, `docs/PLANNING.md` | Décision produit | P1 |
| D4 | `CLAUDE.md` dit encore que les approbations ne sont pas branchées au SSE, contrairement au code et au planning. | `CLAUDE.md`, `server/src/routes/concierges.ts`, `src/hooks/useApprovalStream.tsx` | Documentation | P0 |
| D5 | Le guide de déploiement indique Node 20 « aligné sur la CI », puis installe Node 24 ; la CI utilise Node 24. | `docs/DEPLOIEMENT.md`, `.github/workflows/ci.yml` | Documentation/outillage | P0 |
| D6 | Les compteurs de tests figés dans les documents sont antérieurs à la suite actuelle et vieillissent à chaque ajout. | `docs/PLANNING.md`, `docs/REDESIGN_MAP.md` | Documentation | P1 |
| D7 | Les documentations fonctionnelle et technique portent encore la version 1.0 du 09/07/2026 et ne reflètent pas toutes les livraisons d'août/septembre. | `docs/DOCUMENTATION_FONCTIONNELLE.md`, `docs/DOCUMENTATION_TECHNIQUE.md` | Documentation | P0 |
| J1 | Les CGU et la politique de confidentialité contiennent des mentions éditeur/hébergeur non renseignées et n'ont pas reçu de validation juridique. | `src/pages/Terms.tsx`, `src/pages/Privacy.tsx`, `docs/RELECTURE_JURIDIQUE.md` | Externe/juridique | Bloquant production |
| J2 | Assurance, garde des vélos, rétractation, médiation, conservation et transferts hors UE nécessitent des décisions non déductibles du code. | `docs/RELECTURE_JURIDIQUE.md` | Juridique/produit | Bloquant production |
| J3 | Aucune politique de purge n'est implémentée pour les journaux d'audit et les écritures comptables ; la durée doit d'abord être fixée juridiquement. | `server/prisma/schema.prisma`, `server/src/gdpr.ts`, `docs/RELECTURE_JURIDIQUE.md` | Juridique/backend | P0 après arbitrage |
| P1 | En production, seuls les secrets JWT font actuellement l'objet d'un contrôle de cohérence fort au démarrage. | `server/src/env.ts` | Backend/ops | P0 |
| P2 | Les combinaisons incomplètes Stripe, S3, VAPID, cookies cross-site et Redis multi-instance peuvent conduire à un service dégradé ou mal configuré. | `server/src/env.ts`, `server/.env.example` | Backend/ops | P0 |
| P3 | Les readiness checks ne vérifient que PostgreSQL, pas le mode opérationnel attendu des intégrations. | `server/src/app.ts` | Backend/ops | P1 |
| P4 | Sauvegarde/restauration PostgreSQL et persistance des uploads locaux sont documentées, mais pas testées automatiquement. | `docs/DEPLOIEMENT.md`, `server/src/storage.ts` | Ops | P0 production |
| C1 | Le workflow CI couvre front, back et E2E, mais l'historique signale des jobs non assignés et ne définit pas de contrôle synthétique de fraîcheur. | `.github/workflows/ci.yml`, `docs/REDESIGN_MAP.md` | CI/plateforme | P0 |
| C2 | Lorsqu'un serveur API ou preview ne démarre pas, les boucles CI atteignent leur terme sans assertion explicite avant Playwright. | `.github/workflows/ci.yml` | CI | P0 |
| C3 | Les logs API/preview et les éléments de diagnostic ne sont pas publiés systématiquement après un échec E2E. | `.github/workflows/ci.yml` | CI | P1 |

## 4. Lots d'implémentation proposés

### Lot 8A — Remise en cohérence documentaire

**Périmètre**

- remplacer `prisma db push` par les migrations versionnées dans le README ;
- décrire correctement Stripe réel et son mode mock de repli ;
- marquer les reçus et bordereaux PDF comme livrés ;
- retirer Mobile Money du périmètre livré/prévu ou l'ajouter explicitement au backlog
  après arbitrage produit ;
- corriger l'état du SSE d'approbation ;
- aligner tous les prérequis sur Node 24 ;
- remplacer les compteurs de tests fragiles par une date et une commande de preuve,
  ou les régénérer lors de chaque point de contrôle ;
- remettre à niveau les documents fonctionnel et technique ;
- ajouter la présente cartographie à l'index documentaire.

**Critères d'acceptation**

- aucune occurrence contradictoire trouvée par les recherches ciblées ;
- une seule procédure de migration en développement et en production ;
- distinction explicite entre fonctionnalité implémentée et intégration activée ;
- versions et dates de documentation mises à jour ;
- liens de l'index valides.

### Lot 8B — Dossier juridique et garde-fou de publication

**Périmètre implémentable sans conseil juridique**

- convertir les mentions manquantes en checklist de livraison avec responsable et
  statut ;
- fournir un gabarit de variables éditoriales à renseigner ;
- ajouter un contrôle automatisé qui échoue si les placeholders juridiques restent
  présents dans un build marqué pour la production ;
- documenter le protocole : validation, mise à jour de `TERMS_VERSION`, éventuelle
  réacceptation, preuve et date d'entrée en vigueur.

**Dépendances externes non implémentables par le code seul**

- identité et coordonnées de l'éditeur, du directeur de publication, de l'hébergeur
  et du médiateur ;
- régime de responsabilité et d'assurance ;
- droit applicable, rétractation et âge minimum ;
- durées de conservation ;
- qualification des sous-traitants et transferts internationaux.

**Critères d'acceptation**

- avis juridique formel archivé ou référencé ;
- aucun placeholder dans les pages publiées ;
- `TERMS_VERSION` incrémentée avec tests ;
- décision explicite sur la réacceptation des comptes existants ;
- politique de conservation traduite en tâches backend datées.

### Lot 8C — Préflight de production et intégrations externes

**Périmètre**

- introduire une validation typée de la configuration, distincte entre développement,
  test et production ;
- refuser en production les configurations partielles suivantes :
  - Stripe activé sans clé publique ou secret webhook ;
  - S3 sélectionné sans bucket ni URL publique ;
  - une seule clé VAPID présente ;
  - cookie `SameSite=None` dans un contexte incompatible ;
- exposer dans la readiness un état non secret des capacités attendues/activées ;
- créer une commande de préflight déployable avant migration et redémarrage ;
- documenter et tester une procédure de sauvegarde/restauration PostgreSQL ;
- documenter la persistance obligatoire de `UPLOAD_DIR`, ou imposer S3 en
  multi-instance ;
- fournir une matrice de recette sandbox pour Mapbox, Stripe, Connect, Resend,
  Web Push, S3 et Redis/SSE.

**Critères d'acceptation**

- démarrage refusé avec un message précis pour chaque configuration partielle ;
- aucun secret retourné par health/readiness ;
- tests unitaires de toutes les règles de préflight ;
- restauration PostgreSQL effectuée sur une base jetable ;
- parcours Stripe test, webhook signé, remboursement et Connect validés ;
- notification email et push reçue sur les environnements de recette ;
- événement SSE reçu entre deux instances via Redis.

### Lot 8D — CI observable et reproductible

**Périmètre**

- conserver les trois jobs front, back et E2E ;
- rendre l'attente API/preview explicitement fautive après expiration ;
- publier `api.log`, `preview.log` et le rapport Playwright même en cas d'échec ;
- ajouter un résumé de job avec versions Node/npm, migrations et résultats ;
- ajouter une exécution planifiée légère ou un mécanisme de suivi de fraîcheur ;
- exiger les trois jobs dans les règles de protection de `main` — réglage GitHub à
  effectuer hors dépôt ;
- documenter une procédure de diagnostic pour les jobs non assignés par GitHub.

**Critères d'acceptation**

- un serveur volontairement non démarré fait échouer l'étape d'attente elle-même ;
- les logs sont récupérables après tout échec E2E ;
- front, backend/PostgreSQL et Playwright passent sur une PR réelle ;
- le statut requis empêche un merge si un des trois jobs échoue ;
- la dernière validation complète est datée et liée depuis le point de contrôle.

## 5. Ordonnancement et dépendances

```text
8A Documentation ───────────────────────────────┐
                                                ├─> recette finale / go-no-go
8B Juridique ──> décisions ──> rétention backend┤
                                                │
8C Préflight/intégrations ──────────────────────┤
                                                │
8D CI ──────────────────────────────────────────┘
```

Ordre recommandé :

1. **8A** immédiatement, car il supprime les consignes contradictoires ;
2. **8D** ensuite, afin que les changements suivants disposent d'une preuve fiable ;
3. **8C** par petites PR indépendantes, chaque intégration gardant son mode local ;
4. **8B** en parallèle pour la collecte des informations, puis implémentation des
   décisions juridiques seulement après validation.

## 6. Découpage conseillé des PR

| PR | Contenu | Risque |
|---|---|---|
| 8A-1 | README, Node 24, SSE et index documentaire | Faible |
| 8A-2 | Actualisation fonctionnelle/technique et stratégie des compteurs de tests | Faible |
| 8D-1 | Assertions de démarrage CI et artefacts de diagnostic | Faible |
| 8C-1 | Validation typée et tests du préflight de production | Moyen |
| 8C-2 | Readiness enrichie sans secrets | Moyen |
| 8C-3 | Runbooks sauvegarde, stockage et recette des intégrations | Faible |
| 8B-1 | Checklist juridique et contrôle anti-placeholders | Faible |
| 8B-2 | Textes validés, version du consentement et éventuelle réacceptation | Élevé, dépend du juriste |
| 8B-3 | Rétention/purge | Élevé, dépend des durées validées |

## 7. Hors périmètre de cette cartographie

- ajout de l'OTP SMS ou de Mobile Money sans décision produit ;
- modification des montants, taux ou règles métier financières ;
- réécriture visuelle des écrans ;
- choix juridique à la place de l'éditeur ou de son conseil ;
- modification des secrets ou réglages GitHub depuis le dépôt.

## 8. Définition globale de terminé

Le point 8 sera considéré corrigé lorsque :

- les documents ne contiennent plus de contradiction connue avec le code ;
- les textes juridiques publiés sont validés et sans placeholder ;
- la production refuse toute configuration incohérente ;
- les intégrations externes ont une preuve de recette ;
- sauvegarde et restauration ont été exécutées au moins une fois ;
- les trois jobs CI sont verts sur le commit candidat et obligatoires avant merge ;
- le point de contrôle indique une date, un commit et les commandes exécutées.

