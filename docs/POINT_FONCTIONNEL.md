# Point fonctionnel — BikeConciergerie

**Date** : 2026-11-19 · **Périmètre** : dépôt complet (front React/Vite, API Express/Prisma)

> **Mise à jour (2026-12-04)** : les tableaux du §3 et les repères du §8 décrivent l'état
> actuel du code, vérifié fichier par fichier et par les tests (CI verte). Tous les points
> P0 et P1 du §5 sont livrés (voir [`PLAN_CORRECTION.md`](./PLAN_CORRECTION.md)) ; le §5 garde
> le constat de départ, avec l'état de chaque point P2. Le §4 est revérifié au 2026-12-04
> (chaque écart porte son état). Les §1 et §6-§7 restent le constat du 2026-11-19.
>
> **Suivi (2026-11-19)** : les cinq points P0 du §5 ont été corrigés dans le **lot 1** du
> [`PLAN_CORRECTION.md`](./PLAN_CORRECTION.md) (mock Stripe, refresh dans le corps, emails
> des avis, idempotence et course des versements), avec tests. Les points P1 restent ouverts
> et sont suivis dans ce plan. Le reste de ce document décrit l'état constaté avant le lot 1.
**Méthode** : lecture des docs (`DOCUMENTATION_FONCTIONNELLE.md`, `DOCUMENTATION_TECHNIQUE.md`,
`PLANNING.md`, `THREAT_MODEL.md`, `RELECTURE_JURIDIQUE.md`, `CLAUDE.md`, README) puis
**vérification dans le code**, fichier par fichier. Aucune exécution (le shell de la session
est indisponible pour cause de permissions Windows) : tout ce qui suit est une revue
**statique**. Les tests, le build et la CI ne sont donc pas rejoués ici ; les compteurs de
fichiers de test sont en revanche vérifiés sur le disque.

---

## 1. Synthèse

Le produit n'est plus un MVP : la quasi-totalité du parcours annoncé par la documentation
est **réellement câblée**, du front jusqu'à la base, y compris les parties difficiles
(paiement Stripe, reversements en lots, grand-livre comptable, litiges, 2FA, PWA, SSE).
C'est un travail de grande ampleur, cohérent, lisible et testé.

Trois constats structurent ce point :

1. **La couverture fonctionnelle est supérieure à ce que dit la doc fonctionnelle.** Celle-ci
   date du 9 juillet 2026 et son §8 (« uploads, reçus, emails à venir », « litiges non
   finalisés », « paiement simulé ») est périmé : ces fonctions sont livrées. Le tableau des
   écrans (§7) omet 11 routes existantes.
2. **La solidité est très inégale selon la zone.** Les invariants « faciles » (rôle relu en
   base, scoping owner, prix serveur, anti-surbooking, RBAC) sont bien tenus. Les invariants
   « difficiles » — idempotence des mouvements d'argent, concurrence, cohérence
   comptable, effacement RGPD — sont tenus **par convention** (commentaire, code appelant)
   plutôt que **par construction** (contrainte SQL, transaction, clé d'idempotence).
3. **La documentation est un bon document d'ingénierie, pas une preuve.** Elle est très
   détaillée et majoritairement exacte sur l'architecture, mais elle contient des
   affirmations de sécurité qui ne sont plus vraies, et des compteurs d'avancement qui ont
   pris du retard. C'est le point d'attention principal d'un dépôt écrit avec Claude Code.

**Verdict** : produit **prêt pour un pilote fermé** (fonctionnellement complet, démonstration
convaincante), **pas prêt pour une mise en production ouverte** tant que les cinq points P0
du §5 ne sont pas traités — dont deux peuvent faire perdre ou verser de l'argent réel et un
expose des emails d'utilisateurs publiquement.

---

## 2. Le produit en une page

Marketplace de **stationnement sécurisé pour vélos**. Trois rôles :

| Rôle | Ce qu'il fait |
|---|---|
| **Cyclist** | Cherche une conciergerie (carte/liste, filtres, distance, dispo temps réel), réserve un créneau, paie, obtient QR + PIN, annule selon la politique, note après check-out, déclare un litige, gère ses données (export/suppression). |
| **Owner** | Crée et exploite une conciergerie (tarifs 4 paliers, photos, politique d'annulation, capacité, blocages), valide les check-in/out, suit revenus et versements, configure Stripe Connect, consulte agenda/iCal et statistiques. |
| **Admin** | Valide les conciergeries, gère utilisateurs/rôles/suspensions, barème de commission versionné, remboursements, litiges, lots de reversement, reporting, grand-livre, journal d'audit. |

Le cycle de vie est complet : `pending → confirmed → in_progress → completed`, avec
`cancelled`, et pour l'argent : paiement → commission → reversement (lot) → remboursement
éventuel. Le modèle de données compte 21 tables (`server/prisma/schema.prisma`).

---

## 3. État fonctionnel par domaine

Légende : **Livré** = chaîne front → API → DB opérationnelle ; **Partiel** = présent mais
incomplet sur un point fonctionnel ; **Absent** = non implémenté.

### 3.1 Comptes, authentification, conformité

| Fonction | État | Preuve / remarque |
|---|---|---|
| Inscription/connexion cyclist & owner, session JWT + refresh | Livré | `server/src/routes/auth.ts`, cookie `httpOnly` `server/src/auth/cookies.ts:18-27` |
| Rotation des refresh tokens, révocation de famille, logout | Livré | `server/src/auth/refreshTokens.ts:50-77` |
| Rôle jamais issu du client, relu en base à chaque requête | Livré | `server/src/middleware/authenticate.ts:18-24,45-54` |
| Verrouillage après N échecs, politique de mot de passe | Livré | `auth.ts:206-229`, `auth/passwordPolicy.ts` |
| Mot de passe oublié (jeton haché, TTL 1 h, anti-énumération) | Livré | `auth/passwordReset.ts`, `auth.ts:407-438` |
| Vérification d'email (lien, renvoi, bannière) | Livré | `auth/emailVerification.ts`, `VerificationBanner.tsx` |
| 2FA TOTP + codes de secours | Livré | `auth/totp.ts`, `auth/mfa.ts` ; échecs comptés dans le verrouillage, anti-rejeu du pas TOTP, mot de passe exigé pour activer/désactiver (P1-16) |
| Suspension de compte à effet immédiat | Livré | `authenticate.ts:51-53`, `admin.ts:436-439` |
| Consentement CGU horodaté + version serveur | Livré | `auth.ts:59,70-74,169-170` |
| Export RGPD / suppression avec anonymisation | Livré | `gdpr.ts` : export sans secret (ni `calendarSecret`) ; effacement des textes libres et des IP/email d'audit, refusé sous réservation, pass ou litige en cours (P1-15) |

### 3.2 Découverte

| Fonction | État | Preuve / remarque |
|---|---|---|
| Carte Mapbox + liste + pagination | Livré | `components/Map.tsx`, `MapSection.tsx:482-507` |
| Recherche texte, filtres prix/capacité/équipements, tri prix | Livré | `src/lib/discovery.ts:55-82` |
| Tri par distance (Haversine) + « Autour de moi » | Livré | `src/lib/geo.ts`, `MapSection.tsx:69-83` |
| Autocomplétion d'adresse (Mapbox) | OK | `useGeocode.tsx` ; le clic ferme la liste et fixe l'adresse de référence des distances (« Autour de : … », effaçable), sans filtre texte (`MapSection.tsx`, `MapSection.test.tsx`) |
| Filtre disponibilité + temps réel SSE | Livré | `useAvailabilities.tsx`, `events.ts`, flux global |
| Notes/avis visibles **dans la liste** | OK | `GET /concierges` sert `average_rating` / `review_count` (agrégat en une requête) ; note et nombre d'avis sur chaque fiche de la liste, tri « Mieux notés » (`MapSection.tsx`, `discovery.ts`) |
| Popup carte « places disponibles » | OK | places libres du créneau choisi, sinon « Capacité : N vélos » ; contenu construit en DOM, sans HTML interpolé (`src/lib/mapPopup.ts`) ; marqueurs atteignables au clavier |

### 3.3 Réservation et paiement

| Fonction | État | Preuve / remarque |
|---|---|---|
| Prix calculé serveur, 4 paliers + repli | Livré | `reservations.ts:71-90,206-211` |
| Anti-surbooking (transaction Serializable) | Livré | `reservations.ts` ; conflit de sérialisation (P2034) rejoué avant de répondre |
| QR + PIN de check-in | Livré | `reservations.ts:237-243`, `ReservationQRCode.tsx` |
| Paiement Stripe (intent/confirm/webhook) + repli mock | Livré | `payments.ts` ; sans clé Stripe, la production refuse de démarrer (`assertProductionPayments`) ; réservation annulée/remboursée impayable (P1-6) ; webhook rejoué en cas d'erreur (P1-7) |
| Reçu PDF | Livré | `payments.ts:365-386`, `pdf.ts` |
| Annulation + politique (délai/frais) | Livré | `recordRefund` (`refunds.ts`) : frais au prorata, `partially_refunded`, reçu conservé (P1-9, P1-10) ; annulation et non-présentation par l'hôte |
| Rappel email unique avant créneau | Livré | `reminders.ts`, `scheduler.ts:38-54` |
| Avis après `completed`, 1 par réservation | Livré | `reviews.ts:64-91`, contrainte `@unique` sur `reservation_id` |
| Expiration des réservations impayées | Livré | annulée après 30 min (`reservationExpiry.ts`, P1-11) ; début dans le passé refusé à la création (tolérance 15 min) |

### 3.4 Espace propriétaire

| Fonction | État | Preuve / remarque |
|---|---|---|
| CRUD conciergerie (tarifs, photos ≤ 8, annulation) | Livré | `concierges.ts:517-607`, `OwnerConciergeForm.tsx` |
| Soumission/validation/re-soumission | Livré | `concierges.ts` ; une modification du contenu validé repasse la fiche `pending` (`REVALIDATED_FIELDS`, P1-12) |
| Capacité + journal d'audit | Livré | `concierges.ts:744-787`, `CapacityAuditLog` |
| Blocages de créneaux | Livré | `concierges.ts:458-514`, `CapacityBlocks.tsx` |
| Check-in PIN / QR | OK | PIN saisi, QR collé ou **scanné à la caméra** (`QrScanner.tsx`, `BarcodeDetector` natif : Chrome/Edge ; ailleurs, saisie manuelle) sur `/owner/validation` et `/controle` ; QR de pass = lien `/controle#qr=…` lu par l'**appareil photo** (iPhone compris) |
| Check-out + surcoût de dépassement | OK | `overstay.ts` : tolérance 15 min, plafond, paiement séparé, vente au grand-livre ; relances J+3, mise en demeure J+10 puis restriction des nouvelles réservations, prescription 2 ans, remboursement admin, webhook Stripe routé vers le dépassement |
| Recouvrement des pénalités, annulations répétées | OK | `penaltyRecovery.ts` (facture à 60 j, paiement en ligne, mise en demeure, blocage des nouveaux sites) ; `sanctions.ts` (avertissement à 2, procédure et suspension décidées par un admin) ; opposables seulement après acceptation des CGU 2026-12-04.1 |
| Non-présentation : contact et place relouée (P1-11) | OK | Deux tentatives de contact tracées exigées avant le constat (`/reservations/:id/contact-attempts`, `no_show_contacts`) ; frais réduits automatiquement si la place est relouée alors que le site est complet (`noShow.ts`, `no_show_relets`) ; CGU 2026-12-04.2 |
| Photo du constat de non-présentation (Décision 2) | OK | Facultative, attestée, ré-encodée sans EXIF, stockage privé (`evidence.ts`), lecture hôte/admin (`/reservations/:id/no-show-photo`, bouton dans les litiges admin), purge 30 jours ; sans photo, frais plafonnés à la première heure / au premier jour ; CGU 2026-12-05.1 |
| Revenus, historique, export CSV | Livré | `commissions.ts:53-179`, `OwnerCommissions.tsx` |
| Stripe Connect (onboarding, statut) | Livré | `routes/payouts.ts:47-103`, `PayoutAccountCard.tsx` |
| Agenda + flux iCal | Livré | `OwnerAgenda.tsx`, `concierges.ts:357-442` |
| Statistiques owner | Livré | `owner.ts:24-196`, `OwnerStats.tsx` (absent de §7 de la doc) |

### 3.5 Administration et finance

| Fonction | État | Preuve / remarque |
|---|---|---|
| Dashboard, validation conciergeries, motifs | Livré | `admin.ts:28-69`, `concierges.ts:628-742` |
| Utilisateurs : rôles, suspension, garde auto-suspension | Livré | `admin.ts:367-441` |
| Barème commission versionné (taux + frais fixe) | Livré | `settings.ts:36-87` |
| Paiements : commission, idempotence, remboursement | Livré | `payments.ts:91-147,263-363` |
| Lots de reversement (génération, versement, retry, annulation) | Livré | `payouts.ts` : claim atomique, clé d'idempotence Stripe `payout_<id>`, garde `payoutId IS NULL` ; compensation des pénalités de l'hôte |
| Litiges (ouverture, arbitrage, rejet) | Livré | `disputes.ts:120-305` |
| Reporting (KPI, séries, top) | Livré | `admin.ts:78-268`, `AdminReports.tsx` |
| Grand-livre + soldes + réconciliation + CSV | Livré | `ledger.ts`, `admin.ts` ; réconciliation interne au journal + rapprochement à la demande avec Stripe (`stripeReconciliation.ts` : encaissements, remboursements, transferts) |
| Journal d'audit admin **et** owner | Livré | `audit.ts`, `AdminAudit.tsx` ; écriture best-effort, « append-only » non garanti en base |
| Marquage manuel « commission payée » | Retiré | routes supprimées (P1-13) : une commission ne passe `paid` que par `processPayout` |

### 3.6 Transverse

| Fonction | État | Preuve / remarque |
|---|---|---|
| PWA (manifest, SW prod, installation, shortcuts) | Livré | `vite.config.ts:31-103`, `InstallAppPrompt.tsx` |
| Notifications push (VAPID) + préférences par canal | Livré | `push.ts`, `PushNotificationsCard.tsx` |
| Code-splitting, lazy routes, chunk Mapbox | Livré | `App.tsx:14-45` |
| Tests backend | Livré, **128 fichiers** (929 tests) | `server/test/**` |
| Tests front | Livré, **100 fichiers** (619 tests) | `src/**/*.test.*` |
| e2e Playwright | Livré | 9 specs (13 tests) : cycliste, hôte (contacts, non-présentation, annulation + pénalité), admin (approbation, procédure, remise de pénalité), accès par pass, parcours pass depuis l’accueil, en-têtes anti-clickjacking, PWA (manifeste et icônes, redémarrage hors ligne par le service worker, pass présenté sans réseau, session conservée au retour du réseau) |
| CI (lint, typecheck, tests, e2e, Postgres) | Livré | `.github/workflows/ci.yml` |
| Accessibilité | Livré | `lang="fr"` ; zone `main` sur chaque écran et lien « Aller au contenu » ; titres sans saut de niveau (`CardTitle` en `h2`, un `h1` sur chaque page, vérifié par `mainLandmark.test.ts`) ; page 404 en français ; fiche en `role="dialog"` avec focus géré ; étoiles d'avis en groupe radio au clavier ; contrastes AA vérifiés (rouge d'erreur du mode sombre relevé à 4,7:1) ; fiches et marqueurs de carte ouvrables au clavier |

---

## 4. Documentation vs code : ce que l'on peut croire

### 4.1 Fiable

- `DOCUMENTATION_TECHNIQUE.md` : architecture, modèle de données, référence API, règles de
  calcul, sécurité. Très précis, cohérent avec le code, y compris les cas limites
  (retombée des paliers, clawback, tickets SSE). C'est **la** spec de référence.
- `THREAT_MODEL.md` : l'analyse STRIDE et les remédiations annoncées sont bien présentes
  dans le code (sauf le point refresh, cf. ci-dessous).
- `CLAUDE.md` : conventions exactes ; c'est le document qui a le mieux résisté.

### 4.2 En retard

*Revérifié le 2026-12-04 : tous ces écarts sont corrigés.*

| Doc | Affirmation (2026-11-19) | État au 2026-12-04 |
|---|---|---|
| `DOCUMENTATION_FONCTIONNELLE.md` §8 | « uploads, reçus PDF, emails à venir », « recherche géo à implémenter », « litiges non finalisés », « paiement simulé » | ✅ §8 décrit l'existant (Stripe, mock en dev/test seulement) |
| §7 (écrans) | 23 routes | ✅ toutes les routes de `App.tsx` y figurent (pass, accès, contrôle, console opérateur, réglages, prospects, organisations ajoutés) |
| §4.2 | « paiement aujourd'hui simulé » | ✅ corrigé |
| §6 | cycle paiement sans `partially_refunded` | ✅ décrit |
| `PLANNING.md` §État au 2026-08-19 | 189 tests / 41 fichiers back, 26 tests / 5 fichiers front | ✅ compteurs retirés : §8 ci-dessous fait foi |
| `README.md` | `npx prisma db push`, « bordereaux à venir », paiements mock | ✅ migrations versionnées, bordereaux livrés, mock limité au dev/test |
| `DOCUMENTATION_TECHNIQUE.md` §2 | Vite 5, React Router (générique) | ✅ Vite 7, TypeScript 5, React Router 7, Vitest 4 |

### 4.3 En avance ou faux

*Revérifié le 2026-12-04.*

- ✅ **§3.2/§4.3 « scan du QR »** : il n'y avait qu'un champ texte à coller. — *Lecture caméra
  (`QrScanner`, `BarcodeDetector`) au check-in de l'hôte et au contrôle des pass ; le champ
  texte reste le repli. Safari (iPhone) n'a pas `BarcodeDetector` : le QR du pass est un lien
  `/controle#qr=…` que l'appareil photo ouvre (Décision 3, Q-10).*
- ✅ **§5 « surcoût facturé »** : le montant était ajouté à `total_amount`, jamais encaissé. —
  *Paiement séparé (`overstay.ts`), `total_amount` intact.*
- ✅ **§3.3/§4.6 « marquer les commissions payées à l'unité ou en lot »** : seules les routes
  API subsistaient. — *Routes retirées (P1-13) ; une commission ne passe `paid` que par un
  versement.*
- ✅ **`DOCUMENTATION_TECHNIQUE.md` et `CLAUDE.md` : « le refresh n'est jamais exposé au
  JavaScript »** — c'était faux : le corps JSON le contenait. — *Corrigé au lot 1 : cookie
  `httpOnly` seul, vérifié par `auth.test.ts` et `auth-cookie.test.ts`.*
- ✅ **Accessibilité « passe a11y ✅ »** : partiellement faux. — *Audit et correctifs livrés
  (voir §3.6).*

### 4.4 Ce que cela dit du développement assisté par Claude Code

Le dépôt porte les marques du mode de production : `CLAUDE.md` comme contrat de travail,
un commit/PR par sujet, une documentation volumineuse écrite en même temps que le code, des
tests par écran, et des commentaires qui expliquent le **pourquoi** (très bonne pratique).

Ce mode produit deux effets visibles :

1. **Une cohérence rare** : conventions, nommage, gestion d'erreurs, états de chargement,
   messages français. La qualité moyenne est élevée.
2. **Des invariants « déclarés » plutôt que « construits »** : le commentaire dit
   « refresh jamais en JS » alors que le corps le contient ; la doc dit « append-only »
   sans trigger SQL ; le code dit « idempotent » sans clé d'idempotence ; les statuts sont
   des `String` sans contrainte. L'IA écrit ce qu'elle *veut* garantir, et le test vérifie
   ce qu'elle a écrit — pas toujours la propriété réelle.

   *État au 2026-12-04 : le refresh est hors du corps JSON et les versements portent une
   clé d'idempotence Stripe (`payout_<id>`), testés tous deux. Depuis le 2026-12-05, la base impose
   aussi le reste (migration `20261205030000_db_invariants`, `server/test/db-invariants.test.ts`) :
   `ledger_entries` refuse modification, suppression et `TRUNCATE` ; `audit_logs` aussi, sauf
   l'effacement RGPD (IP vidée, clés de metadata retirées) ; les principaux statuts
   (réservation, paiement, dépassement, modération, commission, versement, pénalité, litige,
   pass, comptes et types du grand-livre) sont bornés par des contraintes `CHECK`. La branche
   Stripe du paiement et du versement est testée SDK simulé (`payments-stripe.test.ts`).*

C'est exactement le type de dépôt où il faut **des tests adverses** (concurrence,
prod sans clé Stripe, rejeu de webhook) et une **revue humaine des chemins d'argent**, pas
seulement une relecture de la doc.

---

## 5. Trous fonctionnels et risques

> Les cinq points **P0** ci-dessous ont été corrigés le 2026-11-19 (lot 1) ; ils restent
> décrits ici comme constat de départ. Voir [`PLAN_CORRECTION.md`](./PLAN_CORRECTION.md).

### P0 — à corriger avant toute production

| # | Problème | Scénario | Preuve |
|---|---|---|---|
| 1 | **Mode mock silencieux en production** | Déploiement sans `STRIPE_SECRET_KEY` : `/payments/:id/confirm` confirme sans encaisser, crée une commission et un versement « réussi ». Réservations gratuites, comptabilité fictive. | `stripe.ts:8-13`, `env.ts:169`, `payments.ts:229-241` |
| 2 | **Refresh token renvoyé dans le corps JSON** | Un XSS sur l'origine du front appelle `/auth/refresh` (cookie inclus) et lit `refreshToken` : session de 30 jours exfiltrable, malgré le cookie `httpOnly`. | `auth.ts:104-123,333-338` |
| 3 | **Emails des cyclistes exposés publiquement** | `GET /api/reviews?concierge_id=…` est public et renvoie `cyclist_email` : collecte d'adresses, harcèlement, RGPD. | `reviews.ts:16-29`, `serializers.ts:254` |
| 4 | **Double versement possible sur un lot** | Deux clics/administrateurs (ou scheduler + clic) passent tous deux la phase 1 ; le transfert Stripe est émis deux fois, sans clé d'idempotence ni identifiant de transfert stocké. | `payouts.ts:116-179` |
| 5 | **Course à la génération des lots** | Deux `runPayouts` concurrents créent deux lots pour les mêmes commissions ; le second rattache les commissions, le premier reste avec un montant et **zéro** commission, puis est versé. | `payouts.ts:30-71`, `scheduler.ts:15-20` |

### P1 — à traiter dans la foulée

| # | Problème | Effet | Preuve |
|---|---|---|---|
| 6 | Payer une réservation annulée/remboursée est accepté ; le settlement ne vérifie ni le statut ni la capacité | Double débit possible, réservation « ressuscitée », sur-réservation, écriture comptable manquante | `payments.ts:98-147,178` |
| 7 | Les erreurs du webhook sont avalées (réponse 200) et `charge.refunded` n'est pas géré | Stripe ne réessaie pas ; un remboursement fait depuis Stripe est invisible (commission restant due) | `payments.ts:406-426` |
| 8 | Surcoût de dépassement jamais encaissé, commission non recalculée | GMV/reçu/reporting divergent du réel ; le total affiché n'est pas le montant payé | `validation.ts:136-148` |
| 9 | Annulation à 100 % de frais : aucune écriture, commission laissée `pending` | Le propriétaire est payé intégralement alors que le cycliste a payé le prix plein ; frais non comptabilisés | `reservations.ts:339-374` |
| 10 | Annulation partielle enregistrée `payment_status = 'refunded'` | Reçu PDF inaccessible, trace du montant payé perdue, litige impossible. Symétriquement, un litige ouvert sur une résa `partially_refunded` ne peut **jamais** être tranché (`resolve` exige `paid`) : impasse fonctionnelle. | `reservations.ts:343`, `payments.ts:378`, `disputes.ts:42,139` |
| 11 | Aucune expiration des réservations `pending` ; l'owner ne peut pas annuler | Un cycliste bloque la capacité indéfiniment ; l'owner n'a aucun recours | `availability.ts:6`, `reservations.ts:301-303` |
| 12 | Modération contournable après approbation | Nom, adresse, tarifs, photos modifiables sans repasser en `pending` | `concierges.ts:555-607` |
| 13 | Marquage manuel « payée » sans argent ni écriture | L'argent disparaît des compteurs owner et du grand-livre | `commissions.ts:209-267` |
| 14 | Clawback seulement au journal, sans reversal Stripe | Après remboursement d'une commission déjà versée, la plateforme perd la différence | `ledger.ts:58-60`, `payments.ts:316-320` |
| 15 | Effacement RGPD incomplet | `special_requests`, `disputes.reason/resolution`, `audit_logs` (email/IP) survivent ; `calendarSecret` exporté | `gdpr.ts:40,104-136` |
| 16 | 2FA sans verrouillage des échecs ni anti-rejeu, activation sans mot de passe | Brute-force distribué du code ; un code observé est rejouable ; un token volé permet d'imposer son propre 2FA | `auth.ts:269-285,506-560`, `totp.ts:71-81` |

### P2 — qualité, UX, dette

- ✅ Pas de retry sur conflit de sérialisation (`P2034` → 400 « Erreur de base de données ») à
  la réservation : le perdant de la course reçoit un message faux. — *Rejoué depuis.*
- ✅ Prix dupliqué client/serveur (`ConciergeDetail.tsx:76-90` vs `reservations.ts:71-90`). — *Barème
  dans `server/src/pricing.ts`, copié par `src/lib/pricing.ts` pour l'estimation affichée ;
  `src/lib/pricing.test.ts` compare les deux sur une grille de durées et de tarifs. Le serveur fait foi.*
- ✅ Listes admin non bornées (commissions, litiges) ; N+1 de disponibilité par conciergerie. —
  *Commissions et litiges paginés (`GET /disputes` : `limit`/`offset`, onglets ouverts / traités
  comptés en base) ; la carte charge la disponibilité de tous ses sites en une requête
  (`GET /concierges/availability?ids=…`, nombre fixe de requêtes SQL).*
- ✅ SSE d'approbations non récupérable après reconnexion (ticket à usage unique consommé). —
  *`useApprovalStream` rouvre le flux avec un nouveau ticket (délai croissant, 1 s → 30 s) et
  fait recharger la page une fois rétabli.*
- ✅ `index.html` en `lang="en"`, modale sans `role="dialog"`, étoiles sans nom accessible. — *Corrigé
  (voir Accessibilité, §3.6).*
- ✅ États d'erreur avalés (`Payments.tsx:37-42`, préférences de notification dans `Profile`). —
  *`Payments` et les préférences du `Profil` affichent l'échec avec « Réessayer ».*
- ✅ Routes `/owner/disputes` et `/admin/*` hors navigation ; `/owner/agenda` accepte admin,
  `/owner/concierges` non. — *Toutes dans le menu (« Litiges » de l'hôte dans « Plus ») ; les
  pages `/owner/*` sont toutes réservées à l'hôte.*
- ✅ Exports CSV sans neutralisation des formules Excel. — *`toCsv` (`csv.ts`) les neutralise.*
- ✅ `~$CUMENTATION_TECHNIQUE.docx` (fichier de verrou Word) versionné dans `docs/`. — *Retiré.*

---

## 6. Ce qui est solide (à préserver)

- **RBAC serveur systématique** : rôle relu en base, suspension immédiate, scoping owner
  vérifié objet par objet, garde anti-auto-suspension et anti-auto-promotion.
- **Prix et commission calculés serveur** ; le client ne peut pas fixer le montant.
- **Anti-surbooking** correct par chevauchement temporel, en transaction sérialisable.
- **Cycle de vie financier complet** (commission versionnée, lots, litiges, grand-livre,
  exports) : rare à ce niveau de finition.
- **PWA et notifications** réellement abouties (SW prod, installation, push par canal).
- **Ergonomie d'erreur** soignée sur la majorité des écrans (vide ≠ panne, bouton réessayer).
- **Tests** : 57 fichiers back, 38 front, 4 e2e, CI complète — très au-dessus de la moyenne.

---

## 7. Recommandations, par ordre

**Avant pilote (1 semaine)**

1. Interdire le mock hors développement : refuser le démarrage en production sans clé Stripe
   (ou drapeau explicite `ALLOW_MOCK_PAYMENTS`, interdit en prod).
2. Retirer `refreshToken` de **toutes** les réponses JSON ; garder le cookie ; adapter le
   contrat front et les tests qui s'appuient dessus.
3. Retirer `cyclist_email` de la sérialisation publique des avis (nom ou initiales seulement).
4. Rendre le versement idempotent : réserver le lot (`pending → processing` en `updateMany`
   conditionnel), clé d'idempotence `payout_<id>`, stocker l'id de transfert, finaliser de
   façon idempotente.
5. Sérialiser `runPayouts` par owner (transaction + garde `payoutId IS NULL`), et recalculer
   le montant depuis les commissions réellement rattachées.

**Avant ouverture (2–3 semaines)**

6. Settlement : refuser sauf `pending/confirmed` + `payment_status = pending`, revérifier la
   capacité ; webhook : répondre 5xx en cas d'échec pour déclencher le retry Stripe, gérer
   `charge.refunded` et `charge.dispute.created`.
7. Trancher le surcoût : soit l'encaisser (intent + commission + écriture), soit le retirer
   du montant et l'afficher comme « à percevoir » hors facturation.
8. Unifier la règle d'annulation : toujours écrire `cancellation_fee`, ajuster la commission
   au prorata, utiliser `partially_refunded` dès qu'il y a des frais, garder le reçu.
9. TTL des réservations `pending` (15–30 min) + annulation/no-show côté owner.
10. Re-validation (ou a minima audit + signalement) des modifications matérielles d'une fiche
    approuvée.
11. RGPD : effacer les textes libres et les PII d'audit, exclure `calendarSecret` de l'export,
    documenter les durées de conservation (le dossier `RELECTURE_JURIDIQUE.md` le demande déjà).
12. 2FA : compter les échecs dans le verrouillage, mémoriser le pas TOTP consommé, exiger le
    mot de passe pour activer/désactiver.

**Qualité et doc**

13. Ajouter les tests manquants : concurrence (`/confirm`, `/payouts/:id/process`,
    `runPayouts`), branche Stripe réelle (mock du SDK), TTL des `pending`, effacement RGPD
    complet, non-exposition du refresh.
14. Rafraîchir la doc : §7 et §8 de la fonctionnelle, README, compteurs du PLANNING, versions
    de la technique. Idéalement, générer les compteurs depuis le dépôt pour éviter la dérive.
15. Factoriser les gardes de rôle (`ProtectedRoute`) et le calcul de prix (module partagé).

---

## 8. Repères chiffrés

| Indicateur | Valeur |
|---|---|
| Routes front | 47 |
| Pages | 43 |
| Routes API montées | 25 groupes (`server/src/app.ts`) |
| Tables Prisma | 36 |
| Tests back | 128 fichiers (929 tests) |
| Tests front | 100 fichiers (619 tests) |
| e2e Playwright | 9 specs (13 tests) |
| Dernière activité git (reflog local) | ~21 août 2026 |
| Docs les plus récentes | `PLANNING.md` (19 août 2026), `THREAT_MODEL.md`, `RELECTURE_JURIDIQUE.md` |
| Docs les plus anciennes | `DOCUMENTATION_FONCTIONNELLE.md` et `DOCUMENTATION_TECHNIQUE.md` (9 juillet 2026) |

---

## 9. Limites de cette revue

- Revue **statique** : aucun test, build ou appel HTTP n'a été exécuté (shell indisponible).
  Les défauts de concurrence et les branches « clé Stripe présente » sont déduits du code,
  pas observés.
- Les affirmations de la doc sur la CI verte ne sont pas vérifiées ici.
- Les jugements de gravité supposent un déploiement réel avec de l'argent et des données
  personnelles ; en démonstration locale, les P0 n'ont pas d'impact.
