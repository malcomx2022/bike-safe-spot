# Planning & feuille de route — BikeConciergerie

Dernière mise à jour : 2026-12-14 (lot AN)

Ce document décrit l'état d'avancement et la feuille de route priorisée. Il fait
suite à la migration Supabase → PostgreSQL (voir `DOCUMENTATION_TECHNIQUE.md`).

## Légende
✅ Fait · 🟡 Partiel · ⏳ À faire · 🔴 Bloquant MVP

---

## Vue d'ensemble des jalons

| Phase | Thème | État | Priorité |
|-------|-------|------|----------|
| P0 | Migration PostgreSQL + sécurité | ✅ Fait | — |
| P1 | Paiement Stripe + reçus + emails + remboursements | ✅ Terminé | 🔴 P0 |
| P2 | Capacité temps réel + anti-surbooking | ✅ Anti-surbooking + SSE + blocage de créneaux | Haute |
| P3 | Découverte : géoloc, recherche, filtres, tri, **filtre disponibilité temps réel** | ✅ Terminé | Haute |
| P4 | Plans tarifaires (hebdo/mensuel) + règles d'annulation + uploads photos | ✅ Terminé | Moyenne |
| P5 | Reversements automatiques + exports (CSV/PDF) + litiges + reporting ✅ | ✅ Terminé | Moyenne |
| PT | Transverse : tests, CI/CD, durcissement (helmet, rate limiting, logs, /health-/ready, arrêt gracieux, code-splitting) | ✅ | Haute |

---

## P0 — Migration PostgreSQL & sécurité ✅ (terminé)

- ✅ Backend Express + Prisma, schéma SQL porté vers Prisma.
- ✅ Auth JWT maison (bcrypt, access + refresh), middlewares d'autorisation.
- ✅ Routes pour tous les workflows existants.
- ✅ Client API front + réécriture des hooks et pages (fin de `supabase-js`).
- ✅ Correctifs sécurité : escalade de privilèges, prix serveur, commission serveur,
  profils non publics.
- ✅ Vérifié bout-en-bout (backend + navigateur).

---

## P1 — Paiement, reçus, emails & remboursements ✅

| Tâche | Détail | État |
|-------|--------|------|
| Intégration Stripe | Payment Intents (`/intent`), confirmation carte (Stripe Elements), `payment_intent_id` | ✅ |
| Webhooks Stripe | `payment_intent.succeeded` → règle la réservation & la commission ; `account.updated` → cache `payouts_enabled` du propriétaire (Connect) | ✅ |
| Idempotence paiement | `settleReservation` idempotent (confirm + webhook), une seule commission | ✅ |
| Mode mock de repli | Sans clé Stripe : paiement simulé, app pleinement utilisable en local | ✅ |
| Reçus PDF | Génération serveur (pdfkit), route `GET /payments/:id/receipt`, bouton de téléchargement | ✅ |
| Emails transactionnels | Confirmation + reçu PDF joint, à la validation du paiement (Resend, repli log) | ✅ |
| Frais fixes + versioning commission | `commission = taux × total + frais fixe` ; chaque changement crée une **nouvelle version active** (`POST /commission-settings`, historique `/history`) ; chaque commission stocke le taux + les frais appliqués | ✅ |
| Remboursements | `POST /payments/:id/refund` (admin) : refund Stripe si configuré, `payment_status=refunded`, commission `refunded` (exclue des reversements), créneau libéré, email de notification | ✅ |

Implémentation : `server/src/routes/payments.ts` (refund), `server/src/routes/settings.ts`
(versioning), `server/src/stripe.ts`, `server/src/pdf.ts`, `server/src/email.ts`,
`src/pages/AdminCommissions.tsx`, `src/pages/Payments.tsx`, `src/pages/Receipt.tsx`.
Configurer les clés via `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` / `RESEND_API_KEY`
(voir `server/.env.example`).

---

## P2 — Capacité temps réel & anti-surbooking ✅

| Tâche | Détail | État |
|-------|--------|------|
| Calcul dispo par créneau | Disponibilité = `available_capacity − réservations chevauchantes − places bloquées` (`server/src/availability.ts`) | ✅ |
| Vérification à la réservation | Refus (`409`) si le créneau est complet, dans une transaction **sérialisable** (anti-course) | ✅ |
| Endpoint de disponibilité | `GET /concierges/:id/availability?start=&end=` | ✅ |
| Garde de capacité | `available_capacity ≤ capacity` (PATCH capacité + PATCH conciergerie) | ✅ |
| UI de réservation | Formulaire début/fin fonctionnel + affichage dispo live + blocage si complet | ✅ |
| Temps réel (SSE) | Stream `GET /concierges/:id/availability/stream` ; la modale se met à jour sans rechargement (`server/src/events.ts`) | ✅ |
| Multi-instance (Redis pub/sub) | Le bus SSE est adossé à **Redis** quand `REDIS_URL` est défini : un changement (disponibilité **ou approbation**) sur une réplica atteint les clients SSE connectés à **toutes** les répliques (repli `EventEmitter` en mémoire mono-instance sans `REDIS_URL`) | ✅ |
| Temps réel — approbations | Stream `GET /concierges/approvals/stream` (auth par `access_token` en query, EventSource ne pouvant pas poser d'en-tête) : la **file d'attente admin** (`/admin/concierges`) et le **statut côté owner** (`/owner/concierges`) se mettent à jour en direct à la soumission/approbation/rejet. Filtré serveur : l'admin voit tout, l'owner uniquement ses conciergeries | ✅ |
| Blocage de créneaux | Blocages datés (maintenance/fermeture) côté owner : table `capacity_blocks`, endpoints CRUD, UI `CapacityBlocks` | ✅ |

> Note : plutôt qu'un compteur `available_capacity` décrémenté à chaque réservation
> (fragile, dépendant des transitions de statut), la disponibilité est calculée par
> **chevauchement temporel** des réservations actives — correct par construction et
> sans dérive. `available_capacity` reste le nombre de places ouvertes géré par l'owner.

---

## P3 — Découverte, recherche & filtres 🟢

| Tâche | Détail | État |
|-------|--------|------|
| Token Mapbox via env | Lu depuis `VITE_MAPBOX_TOKEN` (repli sur l'ancienne saisie manuelle) | ✅ |
| Géolocalisation navigateur | Bouton « Autour de moi » → position → marqueur + centrage carte + tri distance | ✅ |
| Tri | Prix croissant/décroissant (client) et **distance** (Haversine, `src/lib/geo.ts`) | ✅ |
| Filtres | Recherche texte (ville/adresse/nom), prix horaire max, capacité min, **équipements** | ✅ |
| Recherche d'adresse (autocomplétion) | Géocodage Mapbox (`useGeocode`) → point de référence pour le tri distance ; activé si `VITE_MAPBOX_TOKEN` | ✅ (token requis) |
| Filtre disponibilité temps réel | Sélecteur de créneau (début/fin) dans les filtres + option « Uniquement disponibles » ; le nombre de places libres est affiché par carte et **rafraîchi en direct** via une **unique** connexion SSE globale (`useAvailabilities`, `GET /concierges/availability/stream`) — une réservation/annulation ailleurs met la liste à jour sans rechargement | ✅ |

---

## P4 — Contenu, tarification & annulation

| Tâche | Détail | État | API externe |
|-------|--------|------|-------------|
| Plans tarifaires | Horaire, journalier, **hebdomadaire**, **mensuel** (paliers choisis côté serveur ; repli automatique quand un tarif manque) | ✅ Fait | — |
| Règles d'annulation | Délai gratuit paramétrable (`cancellation_cutoff_hours`) puis frais en % (`cancellation_fee_rate`) ; remboursement Stripe calculé serveur ; annulation possible d'une réservation confirmée | ✅ Fait | Stripe |
| Upload photos conciergerie | Envoi multi-fichiers (owner/admin) ; jusqu'à 8 images, 5 Mo max, JPEG/PNG/WebP/GIF ; galerie côté fiche + vignettes listes. Stockage abstrait `STORAGE_DRIVER` : **`local`** (disque, `/uploads` servi en statique) ou **`s3`** (bucket S3-compatible AWS/MinIO, URL publique) — le contrat `images[]` est identique | ✅ Fait | S3/MinIO (opt-in) |
| Auth téléphone / OTP | Optionnel, post-MVP | ⏳ | Fournisseur SMS |

---

## P5 — Finance avancée, litiges & reporting

| Tâche | Détail | État |
|-------|--------|------|
| Reversements automatiques | **Lots de reversement** (`Payout`) regroupant les commissions dues par owner ; cycle de vie `pending → processing → paid \| failed \| cancelled` avec **retry** ; génération manuelle (`POST /payouts/run`) ou **périodique** (scheduler in-process opt-in `PAYOUT_INTERVAL_MS`, ou cron externe). UI admin : générer, verser, relancer, annuler. Le versement est réalisé via **Stripe Connect transfers** quand Stripe est configuré (repli mock sans clé) ; chaque propriétaire onboarde un **compte connecté** (`/payouts/connect`) | ✅ Fait |
| Exports | **CSV** comptable des reversements (`/payouts/export.csv`) et du grand-livre des commissions (`/commissions/export.csv`, BOM UTF-8 pour Excel) ; **bordereau PDF** par lot (`/payouts/:id/bordereau`, pdfkit). Boutons « Exporter CSV » et « Bordereau » dans l'UI admin | ✅ Fait |
| Litiges | Modèle `Dispute` (réservation contestée par le cycliste) ; arbitrage admin : **remboursement total/partiel** (Stripe) ou **rejet** ; impact sur la commission (le remboursement est prélevé sur la part owner puis la commission plateforme) ; UI cycliste (déclarer/suivre) + UI admin (`/admin/disputes`) | ✅ Fait |
| Reporting admin | Tableau de bord `/admin/reports` : KPIs (GMV, commission, net owner, reversé, remboursements) + séries mensuelles (GMV/commission, reversements), réservations par statut, top conciergeries — via `GET /admin/reports?months=` (graphiques recharts) | ✅ Fait |
| Tableau de bord stats owner | Pendant owner (`/owner/stats`, `GET /owner/stats?months=`, scopé au propriétaire) : KPIs (revenu net, GMV, déjà reversé, en attente de versement, conciergeries, réservations à venir), séries mensuelles (revenu net + réservations), réservations par statut, prochaines arrivées, revenu par conciergerie — graphiques recharts | ✅ Fait |
| Grand-livre | **Journal comptable append-only** (`LedgerEntry`) : chaque événement financier (paiement, versement, remboursement, annulation) écrit une écriture signée par compte (`gmv`, `platform_commission`, `owner_payable`, `owner_paid`, `refund`, `cancellation_fee`). Soldes par compte + **contrôle de réconciliation** (`entrées nettes == comptabilisé`). Endpoints `GET /admin/ledger` (+ filtres/pagination) et `GET /admin/ledger/export.csv` ; page admin `/admin/ledger` (bannière de réconciliation, soldes, journal filtrable, export CSV) | ✅ Fait |

---

## PT — Transverse (à mener en parallèle)

| Tâche | Détail | État |
|-------|--------|------|
| Tests backend | Vitest + supertest (auth, RBAC, prix serveur, commission/idempotence, anti-surbooking, reçu) — `server/test/` | ✅ |
| CI GitHub Actions | Frontend (audit, lint front **et serveur**, typecheck, tests, build), backend (audit, Postgres, migrations, **migrations = schéma**, typecheck, tests, **serveur compilé démarré en production**) et **e2e Playwright** sur chaque PR — `.github/workflows/ci.yml` | ✅ |
| Tests e2e front | Playwright (`e2e/`) : auth, découverte (recherche/tri/géoloc/filtres), anti-surbooking + paiement mock — intégrés à la CI (Postgres + API + preview) | ✅ |
| Tests unitaires front | **Vitest + jsdom + Testing Library** (`src/**/*.test.ts[x]`, `npm test`) : logique pure (géo/Haversine, filtres+tri découverte extraits dans `src/lib/discovery.ts`, `assetUrl`, politique mot de passe) + hook `usePwaInstall`. Lancés dans le job frontend de la CI | ✅ |
| Accessibilité | Passe a11y : `aria-label` sur les boutons icône (fermeture de modale, menu mobile + `aria-expanded`), toutes les images portent un `alt` | ✅ |
| Lint en CI | `npm run lint` (ESLint) dans le job frontend ; `no-explicit-any` en warning | ✅ |
| Migrations Prisma versionnées | Migration initiale `prisma/migrations/` ; CI applique `prisma migrate deploy` (au lieu de `db push`) | ✅ |
| Durcissement infra (app) | **helmet** (en-têtes de sécurité), **rate limiting** par IP (global + auth), **request-id + logs JSON**, **arrêt gracieux** (SIGTERM/SIGINT), endpoints **`/health`** (liveness) et **`/ready`** (DB), **code-splitting** front (routes en `React.lazy` + Map/mapbox lazy) | ✅ |
| PWA installable | Application **installable** (web app manifest + icônes 192/512 + maskable + apple-touch-icon, `theme_color`, `display: standalone`) et **service worker** (Workbox via `vite-plugin-pwa`) : précache du *shell* applicatif, repli `index.html` pour les liens profonds SPA, cache runtime des images ; l'API/SSE (autre origine) n'est jamais interceptée. SW en build de prod uniquement (`vite dev` non impacté) ; e2e Playwright vert avec le SW actif. **Invite d'installation personnalisée** « Installer l'app » (`usePwaInstall` + `InstallAppPrompt`) : bannière discrète déclenchant le prompt natif Chromium, ou instructions « Sur l'écran d'accueil » sur iOS ; masquée si déjà installée ou refusée. **App shortcuts** (manifest `shortcuts`) : raccourcis « Mes réservations » (`/reservations`) et « Rechercher » (`/`) au menu long-press/clic-droit de l'icône installée, avec icônes dédiées | ✅ |
| Observabilité — métriques | `GET /metrics` (Prometheus, `prom-client`) : `http_requests_total` + histogramme `http_request_duration_seconds` (labels méthode/route-pattern/statut) + métriques process (CPU, mémoire, GC, event-loop). Protégeable par `METRICS_TOKEN` | ✅ |
| Observabilité — traçage distribué | **OpenTelemetry** opt-in (`OTEL_EXPORTER_OTLP_ENDPOINT`) : spans HTTP/Express exportés en OTLP, propagation cross-service via `traceparent` (W3C). **Logs structurés** (`logger.ts`) : JSON une ligne par événement (pour agrégation Loki/ELK/Datadog), **corrélés aux traces** (`trace_id`/`span_id`) ; niveau/format via `LOG_LEVEL`/`LOG_FORMAT` | ✅ |
| Durcissement auth | **Politique de mot de passe** (≥ 8 car., min/maj/chiffre, front+back), **verrouillage de compte** après N échecs (`423`), **rotation des refresh tokens** (persistés, usage unique, réutilisation ⇒ révocation famille), `/auth/change-password` + `/auth/logout` révoquant les sessions | ✅ |
| Durcissement anti-usurpation (STRIDE-S) | **Refresh token en cookie `httpOnly`** (retiré de `localStorage`/JS → anti-vol de session XSS ; front en `credentials: include`, cookie `Path=/api/auth` rotatif, révoqué au logout), **CSP** stricte (`index.html` : `script-src 'self'`+Stripe, `object-src 'none'`, `connect-src` = API+Mapbox+Stripe), **garde-fou secrets JWT** en prod (`assertProductionSecrets` : ≥ 32 car., non-placeholder, distincts) | ✅ |
| Durcissement STRIDE (P0 modèle de menace) | **E1** : auto-inscription **admin désactivée en prod** par défaut (`ADMIN_SIGNUP_ENABLED`, opt-in ; code toujours requis si activée). **T1** : **échappement HTML** des données utilisateur (noms, nom de conciergerie) dans tous les emails (`escapeHtml`, `email.ts`) → anti-injection HTML/phishing | ✅ |
| Mot de passe oublié | Flux par email : `/auth/forgot-password` (anti-énumération, toujours `200`) → lien à usage unique haché (`password_reset_tokens`, TTL 1 h) → `/auth/reset-password` (politique appliquée, sessions révoquées). Pages front `/forgot-password` et `/reset-password` | ✅ |
| Journal d'audit | Table append-only `audit_logs` traçant les actions sensibles **admin** (approbation/rejet de conciergerie, changement de rôle, résolution/rejet de litige, run/traitement/relance/annulation de reversement) **et owner** (création/modification/suppression de conciergerie, changement de capacité, création/suppression de blocage) avec acteur, cible, métadonnées JSON et IP. Lecture admin `GET /admin/audit-logs` (filtres action/target_type + pagination) ; vue admin `/admin/audit` | ✅ |
| Notifications transactionnelles | **Alerte owner** à chaque nouvelle réservation (email best-effort à la création) ; **rappel de réservation à venir** au cycliste (email unique, `reservation.reminder_sent_at`, fenêtre `REMINDER_LEAD_HOURS`). Envoi via planificateur in-process opt-in (`REMINDER_INTERVAL_MS`) ou cron externe (`POST /admin/reminders/run`) | ✅ |
| Notifications push (Web Push) | **Notifications système sur l'appareil** (PWA) via **Web Push / VAPID** (`web-push`, opt-in `VAPID_*`). L'utilisateur active les notifications depuis son profil ; le service worker les affiche et ouvre la page utile au clic. Trois déclencheurs, couplés à l'email et respectant les préférences push par type : **rappel de réservation** au cycliste (`reservation_reminder`, ouvre `/reservations`), **alerte owner sur nouvelle réservation** (`new_reservation`, ouvre `/owner`) et **confirmation de paiement** au cycliste (`payment_receipt`, ouvre `/reservations`). Abonnements par appareil (`push_subscriptions`, pruning auto des endpoints morts 404/410). Endpoints `GET /push/public-key`, `POST /push/subscribe|unsubscribe` | ✅ |
| Vérification d'email | Lien à usage unique haché envoyé à l'inscription (`email_verification_tokens`, TTL 24 h) → `/auth/verify-email` renseigne `users.email_verified_at` ; `/auth/resend-verification` pour renvoyer. Vérification souple (n'empêche pas l'usage) ; statut `email_verified` exposé + renvoi côté profil ; **bannière globale non-bloquante** tant que l'email n'est pas confirmé ; page front `/verify-email` | ✅ |
| Qualité front — chunk Map | `mapbox-gl` chargé en **import dynamique** (JS + CSS) au montage de la carte : le chunk de la route Map passe de ~1,6 Mo à ~4,6 Ko, `mapbox-gl` devient un chunk asynchrone chargé à la demande | ✅ |
| Qualité front — lint | **0 warning ESLint** (était 111) : boundary API typée via DTOs (`src/lib/apiTypes.ts`, remplace 42 `any` de `api.ts`), `catch` sans `any` explicite, `useState`/callbacks typés ; override `react-refresh` pour `ui/**` + `hooks/**` (shadcn) ; `exhaustive-deps` documentés (effets intentionnels au montage) | ✅ |
| Préférences de notification | Table `notification_preferences` (par user + type + **canal**, défaut activé). Types opt-out : `payment_receipt`, `reservation_reminder`, `new_reservation` (owner). **Email et push réglés indépendamment** : `GET`/`PATCH /profiles/me/notifications` (email) et `GET`/`PATCH /profiles/me/push-notifications` (push) ; respectées à l'envoi par canal ; les emails de sécurité (vérif, reset) ne sont jamais filtrés. Carte de réglages côté profil (switches email + switches push par type quand le push est activé) | ✅ |
| Double authentification (2FA/TOTP) | Opt-in par utilisateur : `/auth/mfa/setup` → QR/otpauth → `/auth/mfa/enable` (code + **codes de secours** à usage unique) → `/auth/mfa/disable`. `login` exige un code TOTP ou de secours quand activé (`401 { mfa_required }`). Implémentation TOTP maison (RFC 6238, `auth/totp.ts`, sans dépendance) ; secret + `totp_enabled` sur `users`, `mfa_recovery_codes` hachés. UI : carte profil (QR + codes) et champ code à la connexion | ✅ |

---

## État au 2026-12-14 — point de contrôle (après le lot AN)

Lot AN livré (`PLAN_CORRECTION.md`) : CGU et politique de confidentialité réécrites sur les
décisions D1 à D8 (rétractation des pass et formulaire type, exclusion du stationnement daté,
assurance et qualité des hôtes, classement et signalement, préavis de 15 jours, droit applicable,
médiation, sous-traitants, durées de conservation) ; `TERMS_VERSION` = `2026-12-09.1`, version
affichée tenue alignée par un test. Vérifié sur la branche du lot :

| Contrôle | Résultat |
|----------|----------|
| `npm run typecheck` / `npm run lint` (front) | ✅ |
| `npm run lint:server` | ✅ |
| `npx tsc --noEmit` (back) | ✅ |
| `npm test` (Vitest front) | ✅ 636 tests / 104 fichiers |
| `npm test` (Vitest back, Postgres) | ✅ 939 tests / 129 fichiers |
| `npm run build` | ✅ |
| e2e Playwright | ✅ 13 tests / 9 specs |

Plus aucun lot de code ouvert sur D1 à D8. Reste hors code avant la mise en ligne : relecture de
l'avocat (`RELECTURE_JURIDIQUE.md` § 2 ter) et mentions de l'éditeur (raison sociale, SIRET,
adresses, contact) ; adhérer au médiateur (D7) et le saisir dans les réglages ; faire compléter
statut et attestation aux hôtes existants avant de modérer ; retirer l'encart « soumis à la
validation » une fois la relecture faite (en relevant `TERMS_VERSION`).

## État au 2026-12-13 — point de contrôle (après le lot AM, historique)

Lot AM livré (`PLAN_CORRECTION.md`) : décision D4. Exclusion du droit de rétractation énoncée avant
la réservation d'un stationnement daté ; pass en abonnement souscrit sur demande expresse de
démarrage immédiat (case horodatée) ; rétractation en ligne pendant 14 jours (bouton « Se rétracter
du contrat ici », remboursement de la part non écoulée, accusé par email) ; rappel avant la
reconduction d'un pass annuel (L215-1), et à défaut résiliation à tout moment. Vérifié sur la
branche du lot :

| Contrôle | Résultat |
|----------|----------|
| `npm run typecheck` / `npm run lint` (front) | ✅ |
| `npm run lint:server` | ✅ |
| `npx tsc --noEmit` (back) | ✅ |
| `npm test` (Vitest front) | ✅ 625 tests / 102 fichiers |
| `npm test` (Vitest back, Postgres) | ✅ 939 tests / 129 fichiers |
| `npm run build` | ✅ |
| e2e Playwright | ✅ 13 tests / 9 specs |
| `prisma migrate diff` (migration `lot_am_retractation`) | ✅ |
| Serveur compilé en production (`smoke-compiled.sh`) | ✅ |

Reste avant la mise en ligne : **AN** — CGU et politique de confidentialité réécrites (D1 à D8, dont
la rétractation et son formulaire type), `TERMS_VERSION`, relecture de l'avocat. Hors code : adhérer
au médiateur (D7) ; faire compléter statut et attestation aux hôtes existants avant de modérer.

## État au 2026-12-12 — point de contrôle (après le lot AL, historique)

Lot AL livré (`PLAN_CORRECTION.md`) : décisions D1 (attestation d'assurance de l'hôte, vérifiée par
un admin) et D3 (statut professionnel/particulier affiché, données et export DAC7, critères de
classement publiés sur `/classement`, signalement de fiches et d'avis, préavis de 15 jours avant une
hausse des conditions des hôtes). Vérifié sur la branche du lot :

| Contrôle | Résultat |
|----------|----------|
| `npm run typecheck` / `npm run lint` (front) | ✅ |
| `npm run lint:server` | ✅ |
| `npx tsc --noEmit` (back) | ✅ |
| `npm test` (Vitest front) | ✅ 619 tests / 100 fichiers |
| `npm test` (Vitest back, Postgres) | ✅ 929 tests / 128 fichiers |
| `npm run build` | ✅ |
| e2e Playwright | ✅ 13 tests / 9 specs |
| `prisma migrate diff` (migration `lot_al_intermediaire`) | ✅ |
| Serveur compilé en production (`smoke-compiled.sh`) | ✅ |

Reste avant la mise en ligne : **AM** — rétractation des pass en abonnement (D4) ; **AN** — CGU et
politique de confidentialité réécrites (D1 à D8), `TERMS_VERSION`, relecture de l'avocat. Hors
code : adhérer au médiateur (D7) ; faire compléter statut et attestation aux hôtes existants avant
de modérer (en production, l'approbation l'exige).

## État au 2026-12-11 — point de contrôle (après le lot AK, historique)

Lot AK livré (`PLAN_CORRECTION.md`) : décisions D5 (durées de conservation par défaut, purge des
comptes inactifs après 3 ans avec avertissement), D6 (majorité déclarée à l'inscription), D7
(médiateur de la consommation) ; D1 à D8 consignées (`RELECTURE_JURIDIQUE.md` § 2 bis,
`business/DECISIONS_JURIDIQUES.md` § 12). Vérifié sur la branche du lot :

| Contrôle | Résultat |
|----------|----------|
| `npm run typecheck` / `npm run lint` (front) | ✅ |
| `npm run lint:server` | ✅ |
| `npx tsc --noEmit` (back) | ✅ |
| `npm test` (Vitest front) | ✅ 608 tests / 98 fichiers |
| `npm test` (Vitest back, Postgres) | ✅ 907 tests / 127 fichiers |
| `npm run build` | ✅ |
| e2e Playwright | ✅ 13 tests / 9 specs |
| `prisma migrate diff` (migration `lot_ak_conformite`) | ✅ |

Reste avant la mise en ligne (lots suivants) : **AL** — statut professionnel/particulier des hôtes,
données DAC7, critères de classement, signalement de contenus, préavis de 15 jours, attestation
d'assurance (D1, D3) ; **AM** — rétractation des pass en abonnement (D4) ; **AN** — CGU et politique
de confidentialité réécrites (D1 à D8), `TERMS_VERSION`, relecture de l'avocat. Hors code : choisir
et adhérer au médiateur (D7), puis le renseigner dans Admin → Réglages.

## État au 2026-12-10 — point de contrôle (après le lot AJ, historique)

Lot AJ livré (`PLAN_CORRECTION.md`) : E1 à E7. Vérifié sur la branche du lot :

| Contrôle | Résultat |
|----------|----------|
| `npm run typecheck` / `npm run lint` (front) | ✅ |
| `npm run lint:server` | ✅ |
| `npx tsc --noEmit` (back) | ✅ |
| `npm test` (Vitest front) | ✅ 606 tests / 98 fichiers |
| `npm test` (Vitest back, Postgres) | ✅ 893 tests / 126 fichiers |
| `npm run build` | ✅ |
| e2e Playwright | ✅ 13 tests / 9 specs |
| `prisma migrate diff` (aucune migration) | ✅ |

Lot AJ : les clients S3 ont un délai ; durées des jetons, SameSite du cookie, pilote de stockage et
jeton des métriques sont vérifiés au démarrage ; la liste « prêt pour la mise en ligne » signale
`TRUST_PROXY=true`, des tâches périodiques coupées et des images locales avec plusieurs instances ;
les scripts lisent `export` et les guillemets du fichier d'environnement. Le point global du
2026-12-09 est soldé (lots AG à AJ). Restent, hors code : D1 à D8 et la relecture juridique de
`Terms.tsx`.

## État au 2026-12-10 — point de contrôle (après le lot AI, historique)

Lot AI livré (`PLAN_CORRECTION.md`) : F1 à F6. Vérifié sur la branche du lot :

| Contrôle | Résultat |
|----------|----------|
| `npm run typecheck` / `npm run lint` (front) | ✅ |
| `npm run lint:server` | ✅ |
| `npx tsc --noEmit` (back) | ✅ |
| `npm test` (Vitest front) | ✅ 606 tests / 98 fichiers |
| `npm test` (Vitest back, Postgres) | ✅ 877 tests / 125 fichiers |
| `npm run build` | ✅ |
| e2e Playwright | ✅ 13 tests / 9 specs |
| `prisma migrate diff` (aucune migration) | ✅ |

Lot AI : les messages de succès (lots de reversement, virement, pénalité réglée) suivent la
réponse du serveur ; « Rembourser » n'est plus proposé sur un litige de pass ; une fiche fermée
quitte la file de modération (onglet « Fermées ») ; « À reverser » ne compte que ce qui entre au
prochain lot, l'à-venir et le gelé (contestation bancaire) sont dits à part. Restent : lot AJ ;
hors code, D1 à D8 et la relecture juridique de `Terms.tsx`.

## État au 2026-12-10 — point de contrôle (après le lot AH, historique)

Lot AH livré (`PLAN_CORRECTION.md`) : S1 à S4. Vérifié sur la branche du lot :

| Contrôle | Résultat |
|----------|----------|
| `npm run typecheck` / `npm run lint` (front) | ✅ |
| `npm run lint:server` | ✅ |
| `npx tsc --noEmit` (back) | ✅ |
| `npm test` (Vitest front) | ✅ 597 tests / 98 fichiers |
| `npm test` (Vitest back, Postgres) | ✅ 874 tests / 124 fichiers |
| `npm run build` | ✅ |
| e2e Playwright | ✅ 13 tests / 9 specs |
| `prisma migrate diff` (aucune migration) | ✅ |

Lot AH : une rafale d'essais de connexion ne fait plus vérifier que le seuil (tentative réservée
en base avant la vérification) ; le client Stripe d'un compte effacé est supprimé (échec tracé et
signalé) ; les tests des services externes sont plafonnés (5 par service et par admin sur 10 min) ;
le code d'inscription admin est comparé à temps constant. Restent : lots AI, AJ ; hors code, D1 à
D8 et la relecture juridique de `Terms.tsx`.

## État au 2026-12-10 — point de contrôle (après le lot AG, historique)

Nouveau point global (2026-12-10, après les lots AB à AF et la page admin Intégrations) :
20 constats, découpés en lots AG (argent), AH (sécurité et RGPD), AI (interface), AJ
(exploitation et documentation). Lot AG livré (`PLAN_CORRECTION.md`) : M1 à M3. Vérifié sur la
branche du lot :

| Contrôle | Résultat |
|----------|----------|
| `npm run typecheck` / `npm run lint` (front) | ✅ |
| `npm run lint:server` | ✅ |
| `npx tsc --noEmit` (back) | ✅ |
| `npm test` (Vitest front) | ✅ 597 tests / 98 fichiers |
| `npm test` (Vitest back, Postgres) | ✅ 864 tests / 123 fichiers |
| `npm run build` | ✅ |
| e2e Playwright | ✅ 13 tests / 9 specs |
| `prisma migrate diff` (aucune migration) | ✅ |

Lot AG : une réservation payée ne s'annule plus par le cycliste au-delà de 15 minutes après son
début (décision M1 : une absence est une non-présentation) ; une reprise de la part hôte au
résultat inconnu est relue chez Stripe ou réessayée, jamais écrite « refusée » ; une reprise
rendue à l'hôte n'est ni réutilisée ni rendue deux fois. Restent : lots AH, AI, AJ ; hors code,
D1 à D8 et la relecture juridique de `Terms.tsx` (pénalité, versement après la prestation,
annulation après le début).

## État au 2026-12-10 — point de contrôle (après le lot AC, historique)

Lot AC livré (`PLAN_CORRECTION.md`) : M3 à M6 du point global du 2026-12-09 (décision M3 : l'hôte
est payé une fois la prestation rendue, sauf les périodes de pass). Vérifié sur la branche du lot :

| Contrôle | Résultat |
|----------|----------|
| `npm run typecheck` / `npm run lint` (front) | ✅ |
| `npm run lint:server` | ✅ |
| `npx tsc --noEmit` (back) | ✅ |
| `npm test` (Vitest front) | ✅ 588 tests / 97 fichiers |
| `npm test` (Vitest back, Postgres) | ✅ 844 tests / 121 fichiers |
| `npm run build` | ✅ |
| e2e Playwright | ✅ 13 tests / 9 specs |
| `prisma migrate diff` (aucune migration) | ✅ |

Lot AC : `runPayouts` ne rattache une commission qu'une fois la prestation rendue
(`serviceRenderedWhere`) ; un paiement de pénalité remise, soldée, inconnue ou insuffisant est rendu
en entier, tracé une fois et signalé aux admins (`onPenaltyPaymentSucceeded`) ; un renouvellement de
pass ne compte plus comme relocation d'une place abandonnée ; une contestation gagnée ne dégèle que
sous verrou, depuis `on_hold`. Tout le point global du 2026-12-09 est traité ; restent hors du code
les décisions D1 à D8 et la relecture juridique de `Terms.tsx`.

## État au 2026-12-10 — point de contrôle (après le lot AF, historique)

Lot AF livré (`PLAN_CORRECTION.md`) : F1 à F9 du point global du 2026-12-09. Vérifié sur la
branche du lot :

| Contrôle | Résultat |
|----------|----------|
| `npm run typecheck` / `npm run lint` (front) | ✅ |
| `npm test` (Vitest front) | ✅ 588 tests / 97 fichiers |
| `npm run build` | ✅ |
| e2e Playwright | ✅ 13 tests / 9 specs |
| Back | inchangé (aucun fichier serveur touché) |

Lot AF : `/controle` ne perd plus d'entrée hors ligne (file jamais réécrite d'après une copie, 403
d'un collègue gardé) ; formulaire de réservation réservé aux rôles acceptés, lien de connexion pour
un visiteur ; montants nets après remboursement partiel ; coupure d'accès réservée aux gestionnaires ;
« Réessayer » sur les préférences push et la page d'avis ; textes du dépassement alignés sur les CGU ;
accessibilité (`aria-pressed`, `h1`) ; une notification ne redirige plus un onglet ouvert. Reste : lot
AC (argent, décision M3 attendue) ; `Terms.tsx` (pénalité sur le montant initial) attend la relecture
juridique.

## État au 2026-12-10 — point de contrôle (après le lot AE, historique)

Lot AE livré (`PLAN_CORRECTION.md`) : E2 à E9 du point global du 2026-12-09. Vérifié sur la
branche du lot :

| Contrôle | Résultat |
|----------|----------|
| `npm run typecheck` / `npm run lint` (front) | ✅ |
| `npm run lint:server` | ✅ |
| `npx tsc --noEmit` (back) | ✅ |
| `npm test` (Vitest front) | ✅ 570 tests / 93 fichiers |
| `npm test` (Vitest back, Postgres) | ✅ 835 tests / 120 fichiers |
| e2e Playwright | ✅ 13 tests / 9 specs |
| `scripts/smoke-compiled.sh` (`/api/ready`, refus de `TRUST_PROXY=true`) | ✅ |
| `prisma migrate diff` (migration `lot_ae_exploitation`) | ✅ |

Lot AE : index des recherches fréquentes ; variables numériques et `TRUST_PROXY` validées au
démarrage ; délais sur Resend et Web Push ; erreurs de base journalisées (503/409 si passagères) ;
expiration qui ne relit plus sans fin les réservations laissées de côté ; déploiement verrouillé
avec retour automatique ; sauvegarde qui garde `sslmode` et cache le mot de passe ; CI qui vérifie
`/api/ready` et refuse un build sans `VITE_API_URL`. Restent : lots AC (argent, décision M3
attendue), AF (interface).

## État au 2026-12-10 — point de contrôle (après le lot AD, historique)

Lot AD livré (`PLAN_CORRECTION.md`) : S1 à S5 du point global du 2026-12-09. Vérifié sur la
branche du lot :

| Contrôle | Résultat |
|----------|----------|
| `npm run typecheck` / `npm run lint` (front) | ✅ |
| `npm run lint:server` | ✅ |
| `npx tsc --noEmit` (back) | ✅ |
| `npm test` (Vitest front) | ✅ 570 tests / 93 fichiers |
| `npm test` (Vitest back, Postgres) | ✅ 820 tests / 118 fichiers |
| e2e Playwright | ✅ 13 tests / 9 specs |
| `prisma migrate diff` (migration `lot_ad_pin_key_suspension`) | ✅ |

Lot AD : une invitation d'organisation ne s'accepte que si son auteur en a encore le droit ; la
suspension d'un compte ou d'une organisation renouvelle la clé PIN des sites, et `/controle` oublie
un paquet refusé ; l'export RGPD rend les décisions prises sur la personne ; un lien de
réinitialisation ne sert qu'une fois et meurt avec un changement de mot de passe ; les avis d'une
fiche fermée ne sont plus publics. Restent : lots AC (argent, décision M3 attendue), AE
(exploitation), AF (interface).

## État au 2026-12-09 — point de contrôle (après le lot AB, historique)

Point global du 2026-12-09 : 29 constats (argent, sécurité et RGPD, interface, exploitation),
découpés en lots AB à AF. Lot AB livré (`PLAN_CORRECTION.md`) : M1, M2, E1. Vérifié sur la
branche du lot :

| Contrôle | Résultat |
|----------|----------|
| `npm run typecheck` / `npm run lint` (front) | ✅ |
| `npm run lint:server` | ✅ |
| `npx tsc --noEmit` (back) | ✅ |
| `npm test` (Vitest front) | ✅ 569 tests / 93 fichiers |
| `npm test` (Vitest back, Postgres) | ✅ 808 tests / 117 fichiers |
| e2e Playwright | ✅ 13 tests / 9 specs |
| `prisma migrate diff` (migration `lot_ab_argent_incertain`) | ✅ |

Lot AB : une erreur Stripe au résultat inconnu (coupure, 5xx, 409, 429) n'est plus prise pour un
refus — la reprise de la part hôte reste prise et se tranche après le délai de grâce, un lot reste
en cours ; tout virement se cherche chez Stripe avant d'être fait ou annulé ; aucun lot n'est créé
tant que Stripe connaît un virement que la base ignore (restauration), procédure de restauration
complétée. Restent : lots AC (argent), AD (sécurité et RGPD), AE (exploitation), AF (interface) ;
une décision sur la date de versement de l'hôte (M3).

## État au 2026-12-08 — point de contrôle (après le lot AA, historique)

Plan de correction livré jusqu'au lot AA (`PLAN_CORRECTION.md`) : les 31 constats du point global
du 2026-12-08 sont traités (X, Y, Z, AA). Vérifié sur la branche du lot :

| Contrôle | Résultat |
|----------|----------|
| `npm run typecheck` / `npm run lint` (front) | ✅ |
| `npm run lint:server` | ✅ |
| `npx tsc --noEmit` (back) | ✅ |
| `npm test` (Vitest front) | ✅ 566 tests / 92 fichiers (aucun changement front) |
| `npm test` (Vitest back, Postgres) | ✅ 796 tests / 116 fichiers |
| e2e Playwright | ✅ 13 tests / 9 specs |
| `prisma migrate diff` (aucune migration dans ce lot) | ✅ |

Lot AA : sauvegarde et restauration documentées sur la disposition par versions et testées
réellement (`pg_dump`/`psql`), intervalles des tâches, clé Stripe live et origine CORS vérifiés
au démarrage, purge qui ne s'arrête plus sur une preuve, jeton de `/metrics` hors de l'adresse,
verrou commun des tâches. Reste hors du code : un essai réel de sauvegarde et de restauration sur
l'hébergement choisi, avec copie hors du serveur.

## État au 2026-12-08 — point de contrôle (après le lot Z, historique)

Plan de correction livré jusqu'au lot Z (`PLAN_CORRECTION.md`). Vérifié sur la branche du lot :

| Contrôle | Résultat |
|----------|----------|
| `npm run typecheck` / `npm run lint` (front) | ✅ |
| `npm run lint:server` | ✅ |
| `npx tsc --noEmit` (back) | ✅ |
| `npm test` (Vitest front) | ✅ 566 tests / 92 fichiers |
| `npm test` (Vitest back, Postgres) | ✅ 781 tests / 115 fichiers |
| e2e Playwright | ✅ 13 tests / 9 specs |
| `prisma migrate diff` (aucune migration dans ce lot) | ✅ |

Lot X : lien de vérification d'email réservé au compte connecté, dernier owner actif sous verrou,
équipements en liste fermée, invitations plafonnées, jetons masqués dans les traces, export et
effacement RGPD complétés.

## État au 2026-12-08 — point de contrôle (après le lot W, historique)

Plan de correction livré jusqu'au lot W (`PLAN_CORRECTION.md`). Vérifié sur la branche du lot :

| Contrôle | Résultat |
|----------|----------|
| `npm run typecheck` / `npm run lint` (front) | ✅ |
| `npm run lint:server` | ✅ |
| `npx tsc --noEmit` (back) | ✅ |
| `npm test` (Vitest front) | ✅ 545 tests / 89 fichiers |
| `npm test` (Vitest back, Postgres) | ✅ 756 tests / 112 fichiers |
| e2e Playwright | ✅ 13 tests / 9 specs |
| `prisma migrate diff` (aucune migration dans ce lot) | ✅ |

Lot W : reprise de compte (push, compte de versement), motifs de capacité et de blocage au RGPD,
facturation d'organisation réservée owner/billing, restes du lot S.

## État au 2026-12-07 — point de contrôle (après le lot V, historique)

Plan de correction livré jusqu'au lot V (`PLAN_CORRECTION.md`). Vérifié sur la branche du lot :

| Contrôle | Résultat |
|----------|----------|
| `npm run typecheck` / `npm run lint` (front) | ✅ |
| `npm run lint:server` (serveur, lot P) | ✅ |
| `npx tsc --noEmit` (back) | ✅ |
| `npm test` (Vitest front) | ✅ 541 tests / 89 fichiers |
| `npm test` (Vitest back, Postgres) | ✅ 741 tests / 111 fichiers |
| e2e Playwright | ✅ 13 tests / 9 specs |
| `prisma migrate diff` (migrations = schéma, lot P) | ✅ |
| Serveur compilé démarré en production, refusé en development (`scripts/smoke-compiled.sh`, lots P et R) | ✅ |
| Sauvegarde puis restauration dans une base vide (`scripts/backup-db.sh`, `restore-db.sh`, lot R) | ✅ |
| Mise à jour par tag et retour arrière (`scripts/deploy-release.sh`, lot V, sur un dépôt factice) ; API debout avec Redis injoignable | ✅ |

Les chiffres de référence suivent `POINT_FONCTIONNEL.md`.

## État au 2026-11-19 — point de contrôle (historique)

Vérifié sur le dépôt à ce jour (branche `main`, après le lot 1 du plan de correction) :

| Contrôle | Résultat |
|----------|----------|
| `npm run typecheck` (front) | ✅ |
| `npx tsc --noEmit` (back) | ✅ |
| `npm run lint` (front) | ✅ |
| `npm test` (Vitest front) | ✅ 249 tests / 38 fichiers (sous `TZ=UTC`) |
| `npm test` (Vitest back, Postgres) | ✅ 298 tests / 59 fichiers |
| CI GitHub Actions | ✅ (workflow inchangé : lint, typecheck, tests, e2e) |

> Réglé depuis : le fuseau est épinglé (`process.env.TZ = "UTC"` dans `vitest.config.ts`),
> le test `OwnerCommissions` passe sur tout poste (suivi Q-6).

Toutes les phases P0 → P5 et le chantier transverse PT sont livrés (voir tableaux
ci-dessus), y compris le check-out avec surcoût de dépassement
(`server/src/routes/validation.ts`, statut `in_progress` → `completed`).

### Correctifs 2026-11-19 — lot 1 (P0)

Le point fonctionnel du 2026-11-19 a identifié cinq risques bloquants ; ils sont corrigés
et testés (détail dans [`PLAN_CORRECTION.md`](PLAN_CORRECTION.md)) :

1. **Mock Stripe interdit en production** (`assertProductionPayments`, `ALLOW_MOCK_PAYMENTS`
   explicite pour une démo) — plus de réservations gratuites en prod.
2. **Refresh token retiré du corps JSON** — cookie `httpOnly` uniquement.
3. **Email du cycliste retiré des avis publics**.
4. **Versements idempotents** : claim atomique, clé Stripe `payout_<id>`,
   `stripe_transfer_id` persisté, reprise d'un `processing` bloqué.
5. **Génération des lots sans course** : rattachement gardé `payoutId IS NULL`, lot vide
   supprimé, montant recalculé.

S'y ajoutent deux gardes P1 : refus de payer une réservation annulée/remboursée et webhook
qui ne masque plus un échec de settlement (5xx pour déclencher le retry Stripe). Les autres
points P1 (surcoût, annulations, TTL des `pending`, RGPD, 2FA) restent ouverts et sont
suivis dans le plan.

Les correctifs R1 à R4 identifiés le 2026-08-18 ont tous été livrés le jour même
(PR #55 à #58). Seul **R5** reste ouvert : il dépend d'une décision produit.

⚠️ **Avant mise en production** : les textes `/cgu` et `/confidentialite` livrés
avec R1 sont un socle non validé juridiquement. Le dossier
[`RELECTURE_JURIDIQUE.md`](RELECTURE_JURIDIQUE.md) recense les mentions à
compléter, les points demandant un arbitrage et les écarts entre le texte et le
comportement réel du code.

Les anciens fichiers racine `USER_STORIES_STATUS.md` et `ROLES_PERMISSIONS.md`
dataient d'avant la migration Supabase → PostgreSQL et décrivaient un état faux
(« paiement 0 % », « upload photos manquant », « capacité temps réel manquante »).
Ils ont été supprimés : ce document est la source unique de l'avancement, et
`DOCUMENTATION_FONCTIONNELLE.md` celle des rôles et permissions.

---

## Reste à faire

| # | Sujet | Pourquoi | Effort | Priorité |
|---|-------|----------|--------|----------|
| ~~R1~~ | ~~**Consentement CGU / RGPD à l'inscription**~~ — ✅ livré le 2026-08-18 : case à cocher non pré-cochée, `acceptTerms` requis par l'API, horodatage + version (`users.terms_accepted_at` / `terms_version`, `TERMS_VERSION`), pages publiques `/cgu` et `/confidentialite` | — | S | ✅ Fait |
| ~~R2~~ | ~~**Suspension de compte (admin)**~~ — ✅ livré le 2026-08-18 : `users.is_active`, refus immédiat côté `authenticate` (pas d'attente d'expiration du token), login/refresh 403, sessions révoquées, bouton dans `/admin/users`, audit `user.suspend` / `user.reactivate` | — | S | ✅ Fait |
| ~~R3~~ | ~~**Export RGPD & suppression de compte**~~ — ✅ livré le 2026-08-18 : `GET /profiles/me/export` (sans aucun secret) et `DELETE /profiles/me` (mot de passe requis, refus si réservation en cours, anonymisation conservant les pièces comptables, conciergeries désactivées) | — | M | ✅ Fait |
| ~~R4~~ | ~~**Agenda propriétaire + export `.ics`**~~ — ✅ livré le 2026-08-18 : page `/owner/agenda` (calendrier, détail du jour, prochaines échéances) et flux iCal par conciergerie, sans donnée personnelle | — | M | ✅ Fait |
| R5 | **SMS** — *login SMS différé (décision du 2026-12-05)* : le SMS ne servira qu'à la vérification du numéro ou aux notifications, jamais comme facteur unique ; email + TOTP restent la référence | Post-MVP, dépend d'un fournisseur SMS payant ; `DECISIONS_JURIDIQUES.md` §9 | M | Basse |

Effort : S ≈ 1 jour · M ≈ 2–3 jours.

---

## Planning des corrections restantes

| Sprint | Fenêtre | Contenu | Livrable |
|--------|---------|---------|----------|
| S1 — Conformité | ✅ terminé le 2026-08-18 | R1 (consentement CGU/RGPD) + R2 (suspension de compte) | R1 : migration `terms_consent`, 2 tests back + 1 e2e. R2 : migration `user_suspension`, 4 tests back |
| S2 — Droits utilisateurs | ✅ terminé le 2026-08-18 | R3 (export + suppression de compte avec anonymisation) | Livré : `gdpr.ts`, migration `account_deletion`, 5 tests back, carte « Mes données personnelles » au profil |
| S3 — Confort owner | ✅ terminé le 2026-08-18 | R4 (agenda + `.ics`) | Livré : `/owner/agenda`, `server/src/ical.ts`, 3 tests back (jeton, absence de données personnelles, cloisonnement entre propriétaires) |
| Backlog | — | R5 (SMS : vérification du numéro, notifications) | **Seul reste du planning.** Login SMS différé, jamais facteur unique. Nécessite le choix (et le budget) d'un fournisseur SMS : à arbitrer avant de démarrer |

Règle de travail inchangée : une branche et une PR par sujet, CI verte avant merge
(typecheck front + back, tests unitaires, tests d'intégration, e2e Playwright).
