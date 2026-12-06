# Cartographie préalable — point 9, reste à faire

Date de cadrage : 2026-09-18  
Statut : **cartographie préalable à l'implémentation et à la recette de production**

## 1. Objectif et articulation avec le point 8

Le point 8 recense les incohérences et les risques. Le point 9 transforme les dix
actions restantes et le backlog produit en un **plan de livraison opérationnel**.
Cette cartographie ne déclare pas une intégration « validée » uniquement parce que
son code existe : elle demande une preuve reproductible sur un environnement de
recette, puis une preuve distincte en production.

Les sujets juridiques, CI, documentation et préflight déjà cadrés dans
`CARTOGRAPHIE_CORRECTIONS_POINT_8.md` ne sont pas dupliqués. Le présent document
précise leurs livrables de sortie et leur place dans le chemin critique du lancement.

## 2. État de départ vérifié dans le dépôt

| Domaine | Déjà disponible | Preuve encore attendue |
|---|---|---|
| Juridique | Pages CGU/confidentialité, consentement versionné, dossier de relecture | Textes complétés et validés, décision de réacceptation et de conservation |
| Stripe | Payment Intents, Elements, webhook, remboursements, Connect, mode mock | Recette avec clés test, signatures webhook et compte Connect de test |
| Emails | Resend avec repli log | Réception, délivrabilité, expéditeur vérifié et scénarios d'échec |
| Web Push | VAPID, abonnements, préférences, service worker | Validation navigateur/appareil et clic vers la bonne route |
| CI | Jobs front, backend/PostgreSQL et Playwright | Exécution GitHub récente, verte et obligatoire avant merge |
| PostgreSQL | Migrations Prisma et guide de déploiement | Migration vierge, montée de version, sauvegarde et restauration prouvées |
| Images | Drivers local et S3-compatible | Persistance/restitution après redéploiement et test multi-instance |
| Temps réel | SSE, tickets, limite de connexions et Redis Pub/Sub | Propagation inter-instance et reconnexion sous coupure |
| Documentation | Documentation riche et cartographie du point 8 | Suppression des contradictions et point de contrôle daté |
| Secrets | Contrôle des secrets JWT de production | Inventaire, rotation, stockage et validation des autres intégrations |

## 3. Registre des travaux

| ID | Travail | Livrable attendu | Dépendance | Priorité |
|---|---|---|---|---|
| R9.1 | Validation juridique | CGU/confidentialité validées, sans placeholder, avec version et date d'effet | Informations éditeur + juriste | Bloquant lancement |
| R9.2 | Recette Stripe | Rapport Payment Intent, webhook, remboursement et Connect | Compte Stripe test | Bloquant paiement réel |
| R9.3 | Recette Resend/Web Push | Rapport de délivrance email et matrice navigateurs push | Domaine email + clés VAPID | P0 |
| R9.4 | CI complète | Trois jobs verts, artefacts disponibles et statuts requis | GitHub Actions | Bloquant merge candidat |
| R9.5 | Sauvegarde/restauration | Runbook et restauration chronométrée d'un dump vérifié | PostgreSQL de recette | Bloquant lancement |
| R9.6 | Stockage des photos | Choix local persistant ou S3, avec test de redéploiement | Architecture d'hébergement | P0 |
| R9.7 | Redis/SSE multi-instance | Test de propagation et de reconnexion entre deux API | Redis + deux instances | P0 si horizontal |
| R9.8 | Documentation | Sources alignées et point de contrôle actualisé | Lot 8A | P0 |
| R9.9 | Migrations | Tests base vierge et upgrade d'une copie représentative | Sauvegarde R9.5 | Bloquant déploiement |
| R9.10 | Secrets et comptes initiaux | Secrets rotatifs, admin seed sécurisé, inventaire des propriétaires | Coffre de secrets | Bloquant lancement |
| B9.1 | Authentification SMS/OTP | Décision go/no-go et fournisseur, puis spécification | Budget/fournisseur | Backlog bas |
| B9.2 | Mobile Money | Décision marché, fournisseur et règles de remboursement | Produit/conformité | Backlog non engagé |
| B9.3 | Refonte visuelle | Lots du pack de redesign, sans régression fonctionnelle | Validation design | Backlog séparé |

## 4. Fiches de recette

### R9.1 — Juridique

**Actions internes**

- fournir au conseil le comportement réel décrit dans `RELECTURE_JURIDIQUE.md` ;
- renseigner éditeur, directeur de publication, hébergeur, contact/DPO et médiateur ;
- tracer les décisions sur assurance, garde, responsabilité, rétractation, majorité,
  conservation et transferts internationaux ;
- reporter les textes validés dans `Terms.tsx` et `Privacy.tsx` ;
- incrémenter `TERMS_VERSION` et tester la preuve de consentement ;
- décider si les utilisateurs existants doivent accepter la nouvelle version.

**Sortie obligatoire** : validation formelle référencée, aucun placeholder, date
d'effet publiée et stratégie de réacceptation documentée.

### R9.2 — Stripe et Stripe Connect

**Matrice minimale**

| Scénario | Résultat attendu |
|---|---|
| Paiement accepté | Réservation confirmée, commission unique, reçu et écritures cohérentes |
| Double webhook | Aucun double règlement ni double commission |
| Paiement refusé | Réservation non réglée, aucune commission |
| Remboursement total | Paiement/commission remboursés et disponibilité libérée |
| Remboursement partiel de litige | Répartition owner/plateforme conforme et grand-livre équilibré |
| Onboarding Connect | Compte owner lié, retour applicatif et état `payouts_enabled` actualisé |
| Reversement | Transfert unique, lot payé et commissions rattachées |
| Échec de transfert | Lot `failed`, motif conservé et relance idempotente |

**Preuves** : identifiants Stripe de test, événements webhook, captures des états API,
extrait de réconciliation et rapport sans données de carte.

### R9.3 — Resend et Web Push

Pour les emails, vérifier inscription, réinitialisation, paiement, nouvelle
réservation, rappel et remboursement. Contrôler l'expéditeur, les liens publics,
la pièce jointe PDF, l'échappement HTML et le respect des préférences.

Pour le push, tester au minimum Chromium desktop, Android installé et, si le marché
le requiert, Safari/iOS compatible. Vérifier l'autorisation refusée, le
désabonnement, le nettoyage d'un endpoint expiré et la navigation au clic.

**Sortie obligatoire** : matrice datée indiquant envoyé, reçu, ouvert et erreur
attendue pour chaque canal et chaque type de notification.

### R9.4 — CI complète

- corriger les attentes API/preview pour qu'elles échouent explicitement ;
- conserver les logs API/preview et le rapport Playwright en artefacts ;
- exécuter frontend, backend avec PostgreSQL et E2E sur une PR réelle ;
- rendre les trois statuts obligatoires sur `main` ;
- consigner URL du run, commit, date, durée et résultat.

Une exécution locale ne remplace pas cette preuve, mais reste requise avant push.

### R9.5 — Sauvegarde et restauration PostgreSQL

Le runbook doit préciser :

- fréquence, rétention, chiffrement et emplacement des sauvegardes ;
- commande de dump cohérent et contrôle d'intégrité ;
- restauration dans une base vide isolée ;
- application des migrations postérieures au dump ;
- contrôles métier après restauration ;
- RPO/RTO mesurés et responsable de l'exercice périodique.

**Sortie obligatoire** : restauration réussie et chronométrée, avec comptes de lignes
et parcours critique vérifiés.

### R9.6 — Stockage des photos

**Décision d'architecture**

- instance unique : volume local persistant, sauvegardé et monté sur `UPLOAD_DIR` ;
- plusieurs instances : S3/MinIO partagé recommandé, URL publique stable et règles
  CORS adaptées.

Tester upload, lecture, galerie, suppression logique/physique prévue, redémarrage,
redéploiement, fichier invalide, limite de taille et accès depuis le frontend.

### R9.7 — Redis et SSE

Le test doit démarrer deux API reliées au même Redis, ouvrir le SSE sur l'instance A,
produire une réservation/annulation ou approbation sur B et constater l'événement sur
A. Ajouter les cas Redis indisponible au démarrage, coupure en cours de connexion,
reconnexion client, expiration du ticket et limite de connexions.

Ce lot n'est obligatoire avant lancement que si le backend est répliqué. En
mono-instance, le mode `EventEmitter` doit être explicitement accepté comme limite
d'exploitation.

### R9.8 — Documentation

Appliquer le lot 8A, puis enregistrer dans le point de contrôle :

- commit candidat ;
- versions Node, npm et PostgreSQL ;
- commandes réellement exécutées ;
- nombres de tests issus du run, et non copiés d'un ancien bilan ;
- liens vers CI et rapports de recette ;
- limitations ou intégrations volontairement désactivées.

### R9.9 — Migrations

Deux chemins doivent être testés :

1. **installation vierge** : création de la base, `prisma migrate deploy`, seed et
   démarrage ;
2. **montée de version** : restauration d'une sauvegarde représentative, application
   des seules migrations manquantes, redémarrage et contrôles métier.

Interdictions de recette : `prisma db push`, modification manuelle du schéma ou
suppression de données pour faire passer une migration.

### R9.10 — Secrets et comptes initiaux

- utiliser un coffre de secrets, jamais un fichier committé ;
- générer des secrets JWT distincts et forts ;
- remplacer ou désactiver les identifiants admin du seed ;
- inventorier Stripe, Resend, VAPID, S3, Redis, Mapbox, métriques et OTLP ;
- attribuer propriétaire, date de création, date de rotation et procédure de révocation ;
- tester la rotation JWT et webhook sans immobilisation prolongée ;
- restreindre l'accès aux métriques et aux consoles fournisseurs.

**Sortie obligatoire** : inventaire sans valeur secrète, responsabilités attribuées
et preuve de rotation des secrets critiques.

## 5. Backlog nécessitant un arbitrage produit

### B9.1 — Téléphone/SMS

**Décidé le 2026-12-05** : login SMS différé ; le SMS ne servira qu'à la vérification du
numéro ou aux notifications, jamais comme facteur unique ; email + TOTP restent la
référence (`docs/business/DECISIONS_JURIDIQUES.md` §9). Avant toute reprise : pays cibles,
valeur métier, coût par SMS, anti-fraude, conservation du numéro et fournisseur.

### B9.2 — Mobile Money

Ce sujet n'est pas engagé par le planning actuel. Une étude doit préciser pays,
opérateurs, devise, confirmation asynchrone, annulation, remboursement, litiges,
commission, rapprochement et disponibilité d'un environnement sandbox.

### B9.3 — Refonte visuelle

La refonte reste un programme séparé. Chaque lot doit conserver les contrats API,
les contrôles de rôle, les états d'erreur explicites, l'accessibilité, les parcours
mobiles, la PWA et les tests existants.

## 6. Chemin critique proposé

```text
Documentation 8A ───────┐
CI R9.4 ────────────────┼─> migrations R9.9 ─> recette candidate ─> go/no-go
Backup R9.5 ────────────┤
Secrets R9.10 ──────────┤
Juridique R9.1 ─────────┤
Stripe R9.2 ────────────┤
Notifications R9.3 ────┤
Stockage R9.6 ──────────┤
Redis R9.7 si répliqué ─┘
```

Ordre conseillé :

1. corriger la documentation et la CI ;
2. arrêter l'architecture d'hébergement, le stockage et les secrets ;
3. prouver sauvegarde/restauration puis migrations ;
4. exécuter les recettes Stripe, notifications et temps réel ;
5. intégrer les textes juridiques validés ;
6. rejouer la recette complète sur le commit candidat ;
7. prendre une décision de lancement documentée.

## 7. Découpage conseillé des PR

| PR | Objet | Contenu principal |
|---|---|---|
| 9-1 | Documentation | Exécution du lot 8A et actualisation du point de contrôle |
| 9-2 | CI | Attentes strictes, artefacts et résumé de preuve |
| 9-3 | Préflight | Validation des configurations et secrets non sensibles |
| 9-4 | Runbooks | Sauvegarde/restauration, stockage et migrations |
| 9-5 | Recette intégrations | Scripts/checklists Stripe, email, push et Redis |
| 9-6 | Juridique technique | Anti-placeholders et protocole de version des textes |
| 9-7 | Juridique validé | Textes définitifs et éventuelle réacceptation |

Les réglages de protection GitHub, les secrets fournisseurs et les décisions du
juriste sont des actions externes : une PR peut documenter leur état, mais ne peut
pas les réaliser à elle seule.

## 8. Go/no-go de production

Le lancement est **NO-GO** tant qu'un des éléments suivants manque :

- validation juridique et disparition des placeholders ;
- CI complète verte sur le commit candidat ;
- restauration PostgreSQL et migration d'upgrade réussies ;
- secrets de production et compte admin initial sécurisés ;
- recette Stripe si le paiement réel est activé ;
- persistance vérifiée des photos ;
- HTTPS, CORS, cookies et webhooks vérifiés sur les domaines définitifs.

Un élément facultatif peut être désactivé au lancement uniquement si le mode dégradé
est explicite, testé et documenté. Le rapport de go/no-go doit contenir pour chaque
ligne : responsable, date, environnement, preuve, résultat et éventuelle dérogation.

