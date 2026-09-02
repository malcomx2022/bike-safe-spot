# Cartographie de refonte — BikeConciergerie

État du dépôt `bike-safe-spot` au 21/08/2026, établi par lecture du code (pas de
la documentation). Sert de référence à la phase 2 du pack de refonte : la
réimplémentation dans Claude Code des maquettes produites par Claude Design.

Ce document répond à deux questions : **quels écrans existent réellement**, et
**sur quoi le pack de prompts se trompe** — parce qu'il s'appuie sur
`DOCUMENTATION_FONCTIONNELLE.md` v1.0, qui a pris du retard sur le code.

---

## 1. Corrections à apporter au pack avant d'aller plus loin

Trois écarts changent le contenu des maquettes en cours. Ils sont classés par
impact décroissant.

### 1.1 La stack n'est pas celle annoncée

Le pack pose en hypothèse « données Supabase ». **Il n'y a plus de Supabase dans
ce projet.** La migration vers une stack auto-hébergée est faite et documentée
dans `CLAUDE.md` :

| Le pack suppose | Réalité |
|---|---|
| Données Supabase | API Express + Prisma + PostgreSQL, auth JWT maison |
| — | Client unique `src/lib/api.ts`, contrat `snake_case` |
| — | Autorisation par middlewares `authenticate` + `requireRole` (plus de RLS) |
| Tailwind + shadcn/ui | Confirmé : Tailwind 3.4, 49 primitives shadcn dans `src/components/ui/` |
| React Router | Confirmé : React Router 7.18, 33 pages |

`supabase/migrations/` subsiste mais n'est plus qu'un historique — la source de
vérité du schéma est `server/prisma/schema.prisma`.

**Conséquence pour Claude Design :** aucune, les maquettes ne dépendent pas de la
base. **Pour Claude Code :** les prompts C0 et C1 doivent retirer la mention
Supabase, sans quoi la migration cherchera des appels qui n'existent pas.
C'est fait : `docs/REDESIGN_PACK.md` est la copie versionnée du pack, avec C0 et
C1 corrigés contre le code. La correction §1.2 y est reportée depuis le 25/08
(garde-fou §4.3 réécrit avec le tableau de preuves, et prompt de paiement P3B
qui ne dit plus « simulé »), et les trois sujets du §1.3 depuis le 02/09 :
`/owner/stats` en écran G du lot P5, la PWA en P0.6 / P7E / C1.4, les
notifications push en P4D. **Les trois écarts sont soldés** ; ce §1 reste
l'historique de ce qui a été corrigé et pourquoi.

### 1.2 Le §8 « Périmètre & limites » est périmé sur six points

Le pack en fait un garde-fou (§4.3) : « ces écrans se maquettent, mais
s'implémentent en état dégradé assumé ». **Ce garde-fou ne s'applique plus.**
Vérifié fichier par fichier :

| §8 de la doc | Réalité dans le code |
|---|---|
| « Paiement : simulé » | Stripe réel — `server/src/stripe.ts` instancie le SDK ; le mode simulé n'est que le repli quand aucune clé n'est configurée. Côté client : `StripePaymentDialog.tsx` |
| « Recherche géographique : à implémenter » | Faite — `useGeocode` (Mapbox), `src/lib/geo.ts`, tri `distance` dans `src/lib/discovery.ts` |
| « Uploads de photos : à venir » | Faits — `server/src/routes/uploads.ts` + `storage.ts` (driver local ou S3/MinIO) |
| « Reçus PDF : à venir » | Faits — `server/src/pdf.ts` produit le reçu de paiement **et** le bordereau de reversement |
| « Emails : à venir » | Faits — `server/src/email.ts` (Resend ou mock), plus rappels de réservation et notifications push Web Push |
| « Litiges : interface prévue, non finalisée » | Cycle complet — `server/src/routes/disputes.ts` : ouverture, liste, détail, arbitrage avec remboursement total ou partiel |

**Conséquence pour Claude Design :** les maquettes de ces écrans ne doivent pas
prévoir d'état dégradé. Le paiement Stripe, l'envoi de photos, le reçu PDF, le
bordereau, le tri par distance et l'arbitrage de litige sont des parcours
complets à maquetter comme tels.

### 1.3 Trois sujets existent dans le code et manquent au pack

| Absent du pack | Où c'est dans le code |
|---|---|
| **`/owner/stats`** — statistiques propriétaire | `src/pages/OwnerStats.tsx` : courbes revenu net et réservations par mois, répartition par statut, revenu par conciergerie, six indicateurs. Le lot P5 ne listait que sept écrans propriétaire ; ajouté en écran G le 25/08 |
| **PWA installable** | `hooks/usePwaInstall.tsx` + `components/InstallAppPrompt.tsx` : invite d'installation (prompt natif Chromium, instructions iOS), montée dans `App.tsx`. Le manifeste de `vite.config.ts` porte aussi `theme_color: "#16a34a"` — l'ancien vert — et six fichiers d'icônes dans `public/`. Reporté le 02/09 en P0.6, P7E et C1.4 |
| **Notifications push Web Push** | `hooks/usePushNotifications.tsx` + `components/PushNotificationsCard.tsx` (section Profil), service worker `public/push-listener.js`. Le pack ne parlait que des préférences d'email ; reporté le 02/09 en P4D |

---

## 2. Les 33 écrans

Route → fichier → rôle requis → provenance des données. La colonne « revu »
indique la dernière refonte fonctionnelle passée sur l'écran (voir §3).

### Public

| Route | Fichier | Données | Revu | Tests |
|---|---|---|---|---|
| `/` | `Index.tsx` → `HeroHome`, `MapSection`, `HowItWorksSection`, `FeaturesSection`, `NetworkSection`, `Footer` | `useConcierges`, `useAvailabilities` (SSE), `useGeocode` | #62 | — |
| — (modale) | `ConciergeDetail.tsx` | `useReviews`, `api.getAvailability` | #76 | — |
| `/cgu` | `Terms.tsx` | statique, `TERMS_VERSION` | #65 | — |
| `/confidentialite` | `Privacy.tsx` | statique | #65 | — |
| `*` | `NotFound.tsx` | — | — | — |

### Authentification

| Route | Fichier | Données | Revu | Tests |
|---|---|---|---|---|
| `/auth` | `Auth.tsx` | `useAuth` → `/auth/login`, `/auth/signup` | **#88** | 9 |
| `/auth/admin` | `AuthAdmin.tsx` | `useAuth`, `api.authConfig` | **#88** | 6 |
| `/forgot-password` | `ForgotPassword.tsx` | `api.forgotPassword` | #88 | 2 |
| `/reset-password` | `ResetPassword.tsx` | `api.resetPassword` | #88 | 4 |
| `/verify-email` | `VerifyEmail.tsx` | `api.verifyEmail` | #88 | 3 |

### Cycliste

| Route | Fichier | Données | Revu | Tests |
|---|---|---|---|---|
| `/reservations` | `Reservations.tsx` | `useReservations` | **#89** | 7 |
| `/reservation/:id/qr` | `ReservationQRCode.tsx` | `api.getReservation`, `api.getValidationByReservation` | **#89** | 11 |
| `/reservation/:id/review` | `ReviewPage.tsx` | `api.getReservation`, `useReviews` | **#89** | 7 |
| `/payments` | `Payments.tsx` | `api.listReservations` | #67 | — |
| `/receipt/:id` | `Receipt.tsx` | `api.getReservation`, reçu PDF serveur | #67 | oui |
| `/profile` | `Profile.tsx` | `api.me`, 2FA, RGPD, push | #68 | oui |
| `/disputes` | `Disputes.tsx` | `api.listDisputes` | #78 | oui |

### Propriétaire

| Route | Fichier | Données | Revu | Tests |
|---|---|---|---|---|
| `/owner` | `OwnerDashboard.tsx` | `api.ownerStats` | #69 | oui |
| `/owner/stats` | `OwnerStats.tsx` | `api.ownerStats` | **#86** | 9 |
| `/owner/agenda` | `OwnerAgenda.tsx` | `listReservations` (fenêtré), `listBlocks`, iCal | **#87** | 15 |
| `/owner/commissions` | `OwnerCommissions.tsx` | `/commissions/mine`, `/payouts?scope=owner` | **#86** | 12 |
| `/owner/validation` | `OwnerValidation.tsx` | `useValidation` (check-in PIN/QR, check-out) | #73 | oui |
| `/owner/concierges` | `OwnerConcierges.tsx` | `api.listMyConcierges`, `useApprovalStream` | #75 | oui |
| `/owner/concierge/new` et `/:id/edit` | `OwnerConciergeForm.tsx` | `createConcierge`, `uploadImages`, `useGeocode` | #77 | oui |
| `/owner/concierge/:id` | `OwnerConciergeDetail.tsx` | + `CapacityManager`, `CapacityBlocks` | #76 | oui |
| `/owner/disputes` | `Disputes.tsx` (partagé) | `api.listDisputes` | #78 | oui |

### Administration

| Route | Fichier | Données | Revu | Tests |
|---|---|---|---|---|
| `/admin` | `AdminDashboard.tsx` | `api.adminStats` | #71 | oui |
| `/admin/concierges` | `AdminConcierges.tsx` | `/concierges/admin`, `useApprovalStream` | **#86** | 14 |
| `/admin/users` | `AdminUsers.tsx` | `api.listUsers` | #80 | oui |
| `/admin/commissions` | `AdminCommissions.tsx` | `useCommissions('admin')` | #81 | oui |
| `/admin/payouts` | `AdminPayouts.tsx` | `api.listPayouts`, bordereau PDF | #81 | oui |
| `/admin/reports` | `AdminReports.tsx` | `api.adminReports` | #81 | oui |
| `/admin/ledger` | `AdminLedger.tsx` | `api.ledger` | #84 | oui |
| `/admin/audit` | `AdminAudit.tsx` | `api.auditLogs`, export CSV | #85 | 10 |
| `/admin/disputes` | `AdminDisputes.tsx` | arbitrage, remboursement partiel | #79 | oui |

**Couverture** : 28 écrans sur 33 ont des tests de page. Les cinq sans tests sont
`Index` (coquille de 47 lignes qui assemble des sections), `NotFound`, `Payments`,
`Terms` et `Privacy`.

### Composants partagés à connaître

`Navigation` (barre par rôle), `Footer`, `VerificationBanner` (bandeau email non
confirmé, monté globalement), `MapSection` (carte + liste + filtres),
`ConciergeDetail` (modale fiche + tunnel de réservation), `StripePaymentDialog`,
`CapacityManager` / `CapacityBlocks`, `PayoutAccountCard` / `PayoutBatches`,
`ReviewForm` / `ReviewsList` / `RatingDisplay`, `PasswordInput`,
`InstallAppPrompt`, `PushNotificationsCard`.

---

## 3. Où en est le projet

### 3.1 Ce qui vient d'être fait

Dix livraisons sur `main` le 21/08, sept revues d'écran plus trois travaux
transverses. Chacune part d'un défaut **mesuré en navigateur**, pas d'une
impression :

| PR | Objet | Défaut principal corrigé |
|---|---|---|
| #85 | Journal d'audit admin | Export CSV silencieusement tronqué |
| #86 | Conciergeries admin | Écran blanc pour tout admin (`profiles` jamais sérialisé) |
| #86 | Revenus propriétaire | 9,20 € affichés pour 2,40 € réellement gagnés |
| #86 | Statistiques propriétaire | KPI cumulés sous une courbe bornée ; solde dû à 0 € |
| #87 | Agenda propriétaire | Planning **et lien iCal privé** d'une autre conciergerie |
| #88 | Authentification | Inscription administrateur impossible à soumettre |
| #89 | Écrans cyclistes | Bouton « Payer » sur une réservation annulée et remboursée |
| #90 | Hooks de données | Panne réseau affichée « Complet » / « Avis (0) » |
| #91 | Découverte | Erreur annoncée après 15 s d'attente muette |
| #92 | CI | `workflow_dispatch` pour relancer le workflow à la demande |

Un motif est revenu sur presque tous les écrans : un `catch` qui ne produit
qu'un toast, sans état d'erreur. Selon la page, cela donnait un compte vide, un
planning périmé, une page blanche ou une roue infinie. La PR #90 a traité le
reste des hooks. **Ce travail est acquis et ne doit pas être perdu à la
refonte** — voir §4.

### 3.2 Ce qui n'est pas vérifié

**Aucune de ces dix livraisons n'a été validée par la CI.** Les runners GitHub
Actions n'assignent plus de job depuis le 20/08 à 10:41 UTC : les runs meurent
en deux secondes, sans exécuter la moindre étape, et leurs logs répondent 404.
Le dernier run vert sur `main` date du 19/08 à 20:11.

Tout repose donc sur des validations locales, faites à chaque livraison :
typecheck front et back, lint, 249 tests front, 290 tests back, build, six tests
e2e Playwright, et une passe en navigateur réel. Une relance sur `main` est
tentée toutes les heures ; elle préviendra dès que les jobs s'exécuteront
vraiment.

### 3.3 État du thème visuel, vu depuis C1

Le socle que le pack veut remplacer est concentré et donc remplaçable sans
douleur :

- `src/index.css` : 68 variables CSS, dont `--gradient-primary` et
  `--gradient-hero` — le dégradé vert→bleu que le pack proscrit.
- `tailwind.config.ts` : famille `bike-*` (`green`, `green-light`, `blue`,
  `blue-dark`, `orange`) branchée sur ces variables.
- Les composants consomment des classes sémantiques (`text-bike-green`,
  `bg-destructive`) plutôt que des couleurs en dur. Le remplacement des variables
  suffit donc à changer la direction artistique, comme le prévoit C1.

Points de friction connus pour C1 et C2 :

- Le dégradé vert→bleu est écrit **en dur dans le JSX** des cinq écrans
  d'authentification (`bg-gradient-to-br from-bike-green via-background to-bike-blue`),
  pas seulement dans les variables.
- L'orange admin (`border-bike-orange`, `bg-bike-orange/10`) est en dur dans
  `AuthAdmin.tsx`.
- Le mapping statut → libellé → couleur existe déjà et est partagé :
  `src/lib/reservationStatus.ts` et `src/lib/commissionStatus.ts`. Le
  `<StatusPill>` demandé par C2 doit **absorber ces fichiers**, pas créer un
  troisième système en parallèle.
- `src/lib/money.ts` (`formatMoney`) est la source unique du formatage monétaire.
  Le passage des montants en JetBrains Mono se fait autour d'elle.

---

## 4. Ce qui ne doit pas être perdu à la refonte

Le pack pose déjà le principe « le rendu change, la logique ne change pas ».
S'y ajoutent des acquis récents, invisibles en maquette mais qui disparaîtront
si un écran est réécrit à partir de la seule image :

1. **Chaque écran distingue « rien à montrer » de « je n'ai pas pu savoir ».**
   Une liste vide n'est pas une panne ; un décompte de places inconnu n'est pas
   zéro ; une conciergerie sans avis chargés n'est pas une conciergerie sans
   avis. Les maquettes P7B prévoient des états vides et des erreurs — il faut
   que les deux restent **deux états distincts**, avec « Réessayer » sur le
   second.
2. **Les bornes réseau.** `GET /reservations` accepte `from`/`to` et `limit` ;
   l'agenda charge le mois affiché ± 1 ; `has_review` voyage avec la réservation
   pour éviter une requête par ligne. Un écran réécrit qui rappelle « toute la
   liste » annulerait ces gains.
3. **Les libellés français normalisés** (`reservationStatusLabel`,
   `commissionStatus`) : aucun statut technique anglais ne doit réapparaître.
4. **Les invariants de `CLAUDE.md`** : rôle jamais issu du client, montants et
   commissions calculés serveur, `recordAudit` sur toute action sensible,
   `escapeHtml` dans les emails, export RGPD sans secret, consentement CGU jamais
   pré-coché.

---

## 5. Plan de migration proposé

Ordre du moins risqué au plus risqué, un lot par session, `npm run build` et la
suite de tests en fin de lot.

| Lot | Écrans | Risque | Point de vigilance |
|---|---|---|---|
| C1 | Socle thème | Faible | Retirer les dégradés en dur du JSX des 5 écrans d'auth, pas seulement les variables |
| C2 | Primitives | Faible | `<StatusPill>` doit absorber `reservationStatus.ts` et `commissionStatus.ts` |
| C3 (P2) | 5 écrans d'auth | Faible | 24 tests de page à faire passer ; ne pas casser la jauge de mot de passe ni la case CGU |
| C4 (P1) | Accueil, fiche, légales | Moyen | `MapSection` porte filtres, carte, pagination et SSE ; `Index` n'est qu'un assemblage |
| C5 (P4) | Compte cycliste | Moyen | `Profile` fait 631 lignes et couvre 2FA, sessions, RGPD, push |
| C6 (P3) | Réservation, QR, avis | Moyen | Le tunnel vit dans la modale `ConciergeDetail`, pas dans une route |
| C7 (P6) | 9 écrans admin | Élevé | Écrans denses, tous testés ; exports CSV et bordereaux PDF à préserver |
| C8 (P5) | 8 écrans propriétaire | Élevé | `OwnerConciergeForm` fait 769 lignes ; `OwnerAgenda` 661 avec occupation à trois niveaux et blocages |

Deux remarques sur l'ordre du pack. D'abord, il place l'espace propriétaire
avant l'admin ; les deux plus gros fichiers du dépôt sont côté propriétaire, ce
qui plaide pour le traiter en dernier. Ensuite, `/owner/stats` doit être ajouté
au lot P5 côté design avant que la migration ne l'atteigne, faute de quoi cet
écran restera à l'ancienne charte.

---

## 6. Ce que Claude Design peut consommer tout de suite

- **Les six points du §1.2** : ces parcours sont complets, à maquetter sans état
  dégradé.
- **`/owner/stats`**, absent du lot P5, à ajouter.
- **PWA et notifications push**, absents du pack : invite d'installation et
  section de préférences push dans le profil.
- **Les états d'erreur distincts des états vides**, sur chaque écran de liste.
- **Le vocabulaire déjà normalisé** : reprendre les libellés de
  `src/lib/reservationStatus.ts` plutôt que d'en inventer.
