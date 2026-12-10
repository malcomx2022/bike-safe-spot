# CLAUDE.md

Guide pour travailler efficacement sur ce dépôt. À lire avant toute modification.

## Vue d'ensemble

**BikeConciergerie** — marketplace de conciergerie / stationnement sécurisé de vélos.
Trois rôles : **cyclist** (client), **owner** (propriétaire de conciergerie), **admin**.

Le projet a été migré **de Supabase vers une stack PostgreSQL auto-hébergée**.
Il y a donc deux applications dans ce dépôt :

- **Racine** (`/`) : frontend React + Vite + TypeScript + shadcn/ui + Tailwind.
  **PWA installable** (`vite-plugin-pwa` dans `vite.config.ts` : manifest + service worker
  Workbox). Le SW n'existe **qu'en build de prod** (`vite dev` sans SW). L'API/SSE (autre
  origine) n'est jamais interceptée — pas de mise en cache des données authentifiées.
  Icônes/manifest dans `public/` (`pwa-*.png`, `maskable-icon-*.png`, `apple-touch-icon-*.png`).
  Invite d'installation « Installer l'app » : `hooks/usePwaInstall.tsx` + `components/InstallAppPrompt.tsx`
  (prompt natif Chromium / instructions iOS ; montée dans `App.tsx`).
  Notifications push : `hooks/usePushNotifications.tsx` + `components/PushNotificationsCard.tsx` (Profil) ;
  handler SW dans `public/push-listener.js` (importé dans le SW Workbox via `vite.config.ts` ; un clic
  ne redirige jamais un onglet ouvert, il met au premier plan celui déjà sur la page ou en ouvre un — Lot AF)
  — « activées » seulement si le serveur a l'abonnement (réinscrit à l'ouverture, Lot U).
  **Lot W** : un abonnement part avec les sessions (`revokeAllForUser` : changement/réinitialisation
  du mot de passe, suspension, réutilisation ; un changement de 2FA le garde) ; `signOut` envoie
  `push_endpoint` à `/auth/logout` puis désinscrit le navigateur (`currentPushSubscription`).
- **`server/`** : API backend Express + Prisma + PostgreSQL, auth JWT maison.

> ⚠️ Il n'y a plus de Supabase. N'ajoute pas `@supabase/supabase-js` ni d'appel
> `supabase.*`. Tout l'accès données passe par l'API (`src/lib/api.ts` côté front,
> routes Express côté back).

> 📌 **Avant de toucher à l'argent, aux avis ou à l'authentification** : lire
> [`docs/PLAN_CORRECTION.md`](docs/PLAN_CORRECTION.md). Il liste les correctifs
> livrés (lot 1) et les invariants à ne pas régresser. `docs/POINT_FONCTIONNEL.md`
> donne l'état fonctionnel de référence.

## Commandes

### Frontend (racine)
```bash
npm install
npm run dev        # http://localhost:8080
npm run build      # build de prod (tsc implicite via vite)
npm run typecheck  # typecheck (le tsconfig racine est une solution :
                   # `npx tsc --noEmit` n'y vérifierait rien)
npm run lint       # eslint
npm run lint:server # eslint du serveur (eslint.server.config.js, outillage de la racine — lot P)
npm test           # tests unitaires Vitest + jsdom/Testing Library (src/**/*.test.ts[x])
npm run test:e2e   # tests e2e Playwright (nécessite API + preview lancés ; e2e/ —
                   # cycliste, hôte, admin, PWA — manifeste, service worker, pass hors ligne
                   # sur /acces ; AUTH_RATE_LIMIT_MAX relevé côté API en CI)
```

### Backend (`server/`)
```bash
cd server
npm install
npm run prisma:generate
docker compose up -d      # PostgreSQL local (port défini dans server/.env)
npm run prisma:migrate    # applique les migrations versionnées (dev) — prisma migrate dev
# (prod/CI : npm run prisma:deploy = prisma migrate deploy)
npm run seed              # admin, taux de commission, formules de pass (+ organisation démo hors prod)
                          # (prod : SEED_ADMIN_EMAIL/PASSWORD au 1er seed, aucun défaut — seedAdmin.ts)
npm run dev               # http://localhost:4000
npm run build && npm start # serveur compilé (dist/src/index.js) : NODE_ENV=production obligatoire
                          # (development/test : ALLOW_NON_PRODUCTION=true, essai local — lot R)
bash scripts/smoke-compiled.sh # après le build : démarrage du compilé en production (CI, lot P)
bash scripts/backup-db.sh [dossier]     # sauvegarde pg_dump datée (lot R ; DATABASE_URL lu dans .env sans l'exécuter — lot AA)
bash scripts/restore-db.sh <fichier>    # restauration dans une base VIDE seulement (lot R ; DATABASE_URL explicite ; PG_BIN = outils de la version du serveur — lot AA ; couper versements + cron avant la bascule — lot AB)
bash scripts/deploy-release.sh <tag>    # mise à jour par version figée, --rollback pour revenir (lot V)
npx tsc --noEmit          # typecheck backend
npm test                  # tests d'intégration (Vitest + supertest, nécessite PostgreSQL)
```

CI : `.github/workflows/ci.yml` lance, sur chaque PR, le lint (front **et serveur**), typecheck,
tests et build front, le typecheck+tests back (avec un PostgreSQL de service), la vérification
**migrations = schéma** (`prisma migrate diff`), le **démarrage du serveur compilé** en production,
et les **tests e2e Playwright** (API + preview lancés dans le job). `server/test/docs-sync.test.ts`
échoue si une route montée manque à la référence API (`DOCUMENTATION_TECHNIQUE.md`), une
migration à la table de `DEPLOIEMENT.md`, ou si `RELECTURE_JURIDIQUE.md` ne cite pas les versions
des CGU en vigueur (lot P).

## Architecture & conventions

- **Contrat d'API en `snake_case`.** Le backend sérialise le camelCase de Prisma
  vers du `snake_case` (voir `server/src/serializers.ts`) pour conserver le contrat
  que le front consommait sous Supabase (`total_amount`, `concierge_id`,
  `hourly_rate`, objets imbriqués `concierge_services` / `profiles`…). Ne casse pas
  ce contrat sans mettre à jour les deux côtés.
- **Client API front** : `src/lib/api.ts`. Un seul point d'entrée typé, gère le
  stockage des tokens (localStorage), l'entête `Authorization`, et le refresh
  automatique sur 401. Ajoute toute nouvelle route ici. **Lot U** : toute requête authentifiée
  passe par `send` (fichiers, exports CSV et reçus PDF compris — jamais de `fetch` direct) ; une
  réponse non JSON (page d'un proxy) est tolérée. Le serveur ne répond **401** que pour un jeton
  refusé : un mauvais mot de passe vaut 400, sinon le client renouvelle et rejoue.
- **Auth front** : hook `src/hooks/useAuth.tsx` → `{ user, profile, userRole, loading,
  signIn, signUp, signOut, updateSession }`. `user = { id, email, role }`. Une modification faite
  ailleurs (2FA, nom) se reporte par `updateSession` (Lot U), sinon une page rouverte la contredit. Au démarrage, seul un
  refus de la session (401/403, `sessionRefused` — Lot Z) efface le jeton : une erreur réseau
  (application relancée hors ligne), un 5xx ou un 429 le gardent et la reprise est retentée
  (`SESSION_RETRY_DELAYS_MS`, retour du réseau), sinon un redémarrage du serveur déconnectait tout le monde.
- **Autorisation back** : middlewares `authenticate` + `requireRole(...)`
  (`server/src/middleware/`) — ils remplacent les anciennes policies RLS.
- **Validation** : `zod` des deux côtés (schémas dans les routes back et les hooks). Messages par
  défaut en français (`z.config(z.locales.fr())` : `src/lib/zodLocale.ts`, `server/src/zodLocale.ts`,
  Lot U).
- **Erreurs API** : le back renvoie `{ error: string }` avec un statut HTTP ; le
  client lève `ApiError` (dans `src/lib/api.ts`). Utilise `err.message` pour l'UI.
  Un chargement qui échoue affiche une erreur et « Réessayer », jamais un état vide
  ou un « Chargement… » infini (ex. `Payments.tsx`, préférences de `Profile.tsx`) — composant
  `ErrorState` (`components/shared/States.tsx`). Un formulaire de modification dont la donnée n'a
  pas pu être relue n'est pas rendu (Lot H, `OwnerConciergeForm`) : l'enregistrer viderait la fiche.
  Un message de succès se décide sur la réponse du serveur (Lot AI : lot créé, virement `paid`,
  pénalité `settled`), jamais sur la seule absence d'erreur. Montants affichés : toujours `formatMoney` (`lib/money.ts`) ; un montant payé après remboursement partiel passe par `paidBreakdown` (`lib/paidAmount.ts`, net = `acquired_amount` — Lot Z ; côté hôte `paidAmountLabel` et, sur une commission, `paidByCyclist` — Lot AF). **Lot O** : une action qui échoue
  garde la saisie (le hook renvoie le succès, cf. `useCommissions`) ; un litige se rembourse sur
  `reservations.acquired_amount` servi par `GET /disputes` (`src/lib/disputes.ts`), jamais sur le
  montant initial.
- **Listes** : toute liste qui grandit sans fin est paginée côté serveur (`limit`/`offset`,
  plafonné ; réponse `{ <items>, total, limit, offset }`), comme commissions, conciergeries
  admin et litiges (`GET /disputes`, + `counts` par onglet). Lot C : commissions admin
  (`GET /commissions/admin`, totaux + `counts` calculés en base), comptes (`GET /admin/users`,
  `q` + `role` côté serveur, `active` = comptes non effacés de la plateforme) et lots de
  reversement (`GET /payouts`, + `due_total`/`due_count`) ; un total affiché n'est **jamais**
  sommé sur la page reçue (Lot AI : « dû » sépare `payable` — versable au prochain lot — d'`upcoming`, et `on_hold`
  est dit à part ; une fiche fermée a son onglet `closed`, hors file de modération). Lot H : pénalités (`GET /penalties`, + `due_total` calculé en base) ;
  `GET /reservations` reste plafonnée (500) — un total ou des onglets se lisent sur
  `GET /reservations/counts` (mêmes filtres, `{ total, by_status, limit }`), et l'écran dit quand la
  liste est tronquée (fiche hôte, agenda). Lot J : `offset` (tri `created_at` puis `id`) et volets
  `payment=due|history|disputable` en base ; les écrans du cycliste (réservations, paiements,
  litiges) les lisent et chargent la suite à la demande — « À payer » ne dépend jamais d'une page. Une liste filtrée ou paginée ignore la réponse d'une vue
  déjà quittée : `useStaleGuard` (`hooks/useStaleGuard.ts`, cf. aussi `OwnerAgenda.tsx`). Pagination
  front : `components/ListPager.tsx`. Les pages `/owner/*` sont réservées à l'hôte.
- **Accessibilité** : chaque page rend son contenu dans `<main id="contenu">` (lien
  d'évitement « Aller au contenu » dans `Navigation.tsx`, qui porte
  `aria-label="Navigation principale"`). `CardTitle` est un `h2` par défaut ; le titre
  principal d'une page sans en-tête passe `as="h1"`. Pas de saut de niveau de titre.
  Tout élément cliquable doit être un `button`/lien (ou `role="button"` + `tabIndex` +
  Entrée/Espace, cf. marqueurs de `Map.tsx`) avec un nom accessible. `mainLandmark.test.ts`
  exige sur chaque page un `<main id="contenu">` et un titre de niveau 1 (Lot O).
- **Routes réservées** : `components/ProtectedRoute.tsx` dans `App.tsx` (`roles={["admin"]}`,
  `roles={["owner"]}`, ou sans rôle pour une page de compte). Toute nouvelle route `/admin*` ou
  `/owner*` la porte — `ProtectedRoute.test.tsx` le vérifie. `/acces` et `/controle` n'en ont
  pas (fonctionnent hors ligne). Le serveur reste juge (`requireRole`).
- **Carte** : le popup d'un marqueur est construit en DOM par `src/lib/mapPopup.ts`
  (`textContent`, jamais `setHTML` avec des données de fiche — anti-XSS) et affiche
  les places libres du créneau choisi, ou la capacité sans créneau.

## Structure

```
src/
  lib/api.ts            # client API typé (unique passerelle réseau)
  hooks/                # useAuth, useReservations, useReviews, useConcierges,
                        # useCommissions, useValidation
  pages/                # une page par route (voir src/App.tsx)
  components/           # composants (ui/ = shadcn générés ; uniquement ceux importés — garde
                        # `ui/unusedUi.test.ts` : un composant ajouté sans usage fait échouer les tests)
server/
  prisma/schema.prisma  # SOURCE DE VÉRITÉ du schéma de données
  prisma/seed.ts
  src/
    index.ts            # app Express + montage des routes
    routes/             # auth, profiles, concierges, reservations, payments, validation, reviews,
                        # commissions, payouts, penalties, disputes, settings, config, employerLeads, organizations, passes, operator, admin, owner (stats), uploads, push,
                        # jobs (cron externe, jeton CRON_TOKEN — lot V)
                        # compliance (assurances, DAC7) et reports (signalements DSA) — lot AL
    redisOptions.ts     # clients Redis en échec rapide (une tentative, REDIS_COMMAND_TIMEOUT_MS — lot V)
    hostTerms.ts        # préavis de 15 jours aux hôtes : version de commission en vigueur, barème programmé (lot AL)
    hostCompliance.ts   # statut d'hôte, données DAC7, attestations d'assurance, garde d'approbation (lot AL)
    platformSettings.ts # réglages plateforme (flags, tarifs proposés) — publics, sans secret
    passPlans.ts        # formules de pass de référence (ensurePassPlans, rejouable)
    passes.ts           # abonnements de pass (startPass, recordPassPeriod, webhooks invoice.*)
    passWithdrawal.ts   # rétractation 14 j et résiliation L215-1 (withdrawPass), rappel de reconduction (lot AM) ;
                        # règles pures dans passWithdrawalRules.ts (lues par le sérialiseur, copiées dans src/lib/passWithdrawal.ts)
    access.ts           # accès aux sites par pass (QR Ed25519 + TOTP, PIN, hors ligne, révocation)
    settlement.ts       # écriture unique d'une vente encaissée (recordSale : commission + grand-livre)
    stripeReconciliation.ts # rapprochement lecture seule avec Stripe (PaymentIntents, remboursements, factures des périodes de pass, transferts ; contestations `DISPUTE-` exclues — Lot T) — /admin/reconciliation/stripe
    integrations.ts     # page admin Intégrations (/admin/integrations) : état des services lu dans `env` (jamais une valeur de secret, aucune clé modifiable), tests sans effet de bord (tracés `integration.test` ; 5 par service et par admin sur 10 min, Lot AH), liste « prêt pour la mise en ligne » qui rejoue les `assertProduction*`
    uploads/            # images envoyées (driver local ; servi sur /uploads ; ignoré par git)
    storage.ts          # stockage images abstrait : driver local (disque) ou s3 (S3/MinIO), via STORAGE_DRIVER ; deleteImage (n'efface que ses propres clés)
    middleware/         # authenticate, authorize, orgRole (rôle d'organisation lu en base), validate, error
    auth/               # password (bcrypt), passwordPolicy, tokens (JWT), refreshTokens (rotation), passwordReset, emailVerification, totp + mfa (2FA), roles
    penalties.ts        # pénalité de l'hôte qui annule (barème, compensation en plusieurs lots, remise admin)
    noShow.ts           # non-présentation : tentatives de contact exigées (2), frais réduits si la place est relouée (P1-11)
    evidence.ts         # preuves PRIVÉES (photo du constat de non-présentation) : EVIDENCE_DIR hors /uploads ou EVIDENCE_S3_BUCKET, ré-encodage sans EXIF, jamais d'URL
    penaltyRecovery.ts  # pénalité non couverte : facture (60 j), paiement en ligne, mise en demeure, blocage des nouveaux sites
    sanctions.ts        # annulations répétées : compte 90 j, avertissement, suspension des sites (décision admin)
    retention.ts        # purge quotidienne : jetons expirés (+30 j) ; durées de conservation (passages, IP/email d'audit) fixées par env, désactivées par défaut
    terms.ts            # SANCTIONS_TERMS_VERSION : aucune sanction sans les CGU qui la prévoient
    refunds.ts          # écriture unique des remboursements (recordRefund, règles prorata/owner_first)
    stripeSync.ts       # webhook : remboursements faits dans Stripe, contestations (gel/dégel/perte)
    audit.ts            # journal des actions sensibles admin (table audit_logs)
    adminAlerts.ts      # alerte email des admins (argent : webhook, reprises, versements — Lot AB)
    stripeErrors.ts     # stripeOutcomeUnknown : refus certain ou résultat inconnu d'un appel Stripe (Lot AB)
    email.ts            # emails transactionnels (Resend/mock) + builders HTML
    reservationExpiry.ts # annulation des réservations `pending` impayées après le délai (P1-11)
    reminders.ts        # rappels de réservation à venir (scheduler + /admin/reminders/run ; email + push)
    notifications.ts    # préférences de notification (opt-out par user/type, respectées à l'envoi)
    push.ts             # Web Push (VAPID, web-push) : sendPushToUser (opt-in VAPID_*), routes/push (subscribe/unsubscribe) ; Lot G : endpoint https d'un service de notification connu seulement (isAllowedPushEndpoint, anti-SSRF), 10 appareils/compte
    metrics.ts          # métriques Prometheus (/metrics) + middleware de timing
    logger.ts           # logs structurés JSON (corrélés aux traces trace_id/span_id ; LOG_LEVEL/LOG_FORMAT)
    tracing.ts          # traçage distribué OpenTelemetry (opt-in OTEL_EXPORTER_OTLP_ENDPOINT ; HTTP+Express) ; REDACTED_QUERY_PARAMS masque les jetons d'URL (Lot X)
    events.ts           # bus SSE temps réel : topics disponibilité + approbations ; EventEmitter local (+ pub/sub Redis multi-instances via REDIS_URL) ; closeUserStreams publie close_user à toutes les instances (lot R)
    serializers.ts      # camelCase Prisma -> snake_case API
docs/                   # documentation technique & fonctionnelle, planning
supabase/migrations/    # HISTORIQUE uniquement — superseded par Prisma
```

## Règles métier à connaître (ne pas réimplémenter côté client)

- **Prix de réservation** calculé **côté serveur** à partir des tarifs de la
  conciergerie et de la durée (`server/src/pricing.ts` : `computeTotal`, `billedHours`,
  `subscriptionPrice`). Le client n'envoie jamais le montant ; la fiche n'**affiche**
  qu'une estimation par `src/lib/pricing.ts`, copie du barème que `src/lib/pricing.test.ts`
  compare au serveur sur une grille de cas — modifier les deux, sinon le test échoue.
- **Conditions figées (Lot F)** : à la création (et pour chaque période de pass), la réservation
  copie les tarifs et la politique d'annulation du site (`booked_hourly_rate`, `booked_daily_rate`,
  `booked_cancellation_cutoff_hours`, `booked_cancellation_fee_rate` ; `bookedTermsOf`,
  `server/src/bookingTerms.ts`). Annulation (`cancellationFeeRateAt`), non-présentation et
  dépassement (`bookedRates`) lisent **la réservation, jamais la fiche du jour** ; le front fait
  de même (`src/lib/bookingTerms.ts`). Toute création directe de réservation doit les fournir.
- **Disponibilité de plusieurs sites** : `GET /concierges/availability?ids=…&start=&end=`
  (`getAvailabilities`, nombre fixe de requêtes, au plus `AVAILABILITY_BATCH_MAX` = 100
  sites) ; `getAvailability` (un site) passe par la même fonction. `useAvailabilities` charge
  en un appel, relit le seul site signalé par le SSE et recharge tout à la reconnexion ; un
  changement de créneau efface d'abord les décomptes du précédent (Lot H).
- **Réglages plateforme** (`server/src/platformSettings.ts`, table `platform_settings`) :
  flags (`passes_enabled`, `hourly_enabled`) et tarifs proposés, lus par `getSettings()`
  (clé absente = défaut). Publics via `GET /api/config` — **n'y mettre aucun secret** ;
  modifiés par `PATCH /api/config` (admin, tracé `settings.update`). `hourly_enabled` off ⇒
  `POST /reservations` refuse (403) toute réservation au tarif horaire (< 24 h entamées) ;
  `passes_enabled` off ⇒ `startPass` refuse (403) toute souscription, les pass en cours continuent (Lot Z).
  La commission n'y est **pas** : elle reste dans `commission_settings` (versionnée).
  **Lot AK (D7)** : médiateur de la consommation = `mediator_name`/`mediator_url` (https)/`mediator_address`,
  affiché par `MediatorNotice` (pied de page, Litiges du cycliste) et rappelé par `mediatorNoticeHtml` dans
  l'email de décision d'un litige (résolu ou rejeté) ; vide ⇒ rien d'affiché et la liste de mise en ligne le
  signale (`mediator`, requis). Aucun lien vers la plateforme RLL (fermée en 2025). Décisions D1–D8 :
  `docs/business/DECISIONS_JURIDIQUES.md` § 12 — aucun plafond d'indemnisation opposé au cycliste (D1).
  **Lot AL (P2B art. 3)** : une **hausse** des conditions faites aux hôtes — taux ou forfait de commission
  (`POST /commission-settings`), barème de pénalité (`PATCH /config`) — n'entre en vigueur que 15 jours
  après l'email aux hôtes (`hostTerms.ts` : `noticeDeadline`, `notifyHostsOfTermsChange`) ; programmée
  (`commission_settings.effective_from`, clé `host_cancel_penalty_scheduled`), retirable avant
  (`/commission-settings/:id/cancel`, `DELETE /config/host-penalty-schedule`) ; une baisse est immédiate.
  Le taux d'une vente se lit **toujours** par `inForceCommission` (version non annulée la plus récente dont
  `effective_from` est passé ; `commissionTerms`), jamais par `is_active` seul ; `promoteDueHostTerms`
  (tâche des rappels) range le drapeau. Les tests épinglent le taux en base (`pinCommissionRate`).
- **Pass en abonnement (lot B3)** : `POST /api/passes` crée un abonnement Stripe ; chaque
  facture payée (`invoice.paid`) crée **une réservation-période** réglée (`passes.ts`,
  `reservations.stripe_invoice_id` unique ⇒ jamais deux fois). Toute vente encaissée —
  ponctuelle ou période de pass — écrit sa commission et son grand-livre par `recordSale`
  (`settlement.ts`) ; ne pas recopier ce calcul. Anti-surbooking : `startPass` refuse (409)
  un site complet sur la première période, dans une transaction sérialisable ; un pass
  `pending` retient sa place 30 min (`countPassHolds`, compté par `computeOccupancy` et
  `getAvailability`). Le renouvellement ne revérifie pas la capacité. Un pass `pending` ou
  `past_due` se règle par `POST /passes/:id/payment` (facture ouverte de l'abonnement ; c'est
  toujours `invoice.paid` qui active). Une demande jamais payée est close après 23 h
  (`expirePendingPasses`) ; ni cette clôture ni l'annulation ne touchent un abonnement payé.
  Une facture livrée en retard ne recule jamais `ends_at` (Lot Y, pass relu sous verrou).
  **Rétractation (Lot AM, D4)** : `POST /passes` exige `immediate_start: true` (case non pré-cochée de la
  fiche, L221-25 ; horodatée `immediate_start_requested_at`). Pendant 14 jours, `POST /passes/:id/withdraw`
  (`passWithdrawal.ts`) arrête l'abonnement, clôt le pass à la date de la demande et rembourse chaque
  période payée moins les jours entamés (`withdrawalSplit` ; rien de dû sans la case), par
  `refundReservation({ passPeriod: true })` — **seule** voie qui rembourse une période de pass, sur le
  PaymentIntent de sa facture ; rejouable (date posée une fois). Pass annuel : rappel L215-1 entre 75 et
  31 jours du terme (`sendPassRenewalNotices`, tâche des rappels, `renewal_notice_for` posé si l'email est
  parti) ; reconduit sans rappel ⇒ `free_termination_since`, résiliable à tout moment par la même route.
  Un stationnement daté n'ouvre pas de rétractation (L221-28 12°) : l'écran le dit avant la réservation.
  **Facture orpheline (Lot F)** : un `invoice.paid` reçu pour un pass `cancelled`/`expired`, sur une
  période au-delà de `ends_at`, n'écrit ni période ni vente : `refundOrphanPassInvoice`
  (`stripeSync.ts`) rend le paiement (clé `pass_orphan_<facture>`), trace `pass.orphan_refund` une
  fois et alerte les admins.
- **Formules dans la fiche** (`ConciergeDetail.tsx`) : pass **mensuel** et **annuel** =
  abonnements (`api.subscribePass` ⇒ 1re facture réglée par `StripePaymentDialog`, ou
  active d'emblée en mock), proposés seulement si le site a un `monthly_rate` ; pass
  **journée** = réservation ordinaire de 24 h ; toute réservation (sur mesure comprise) enchaîne sur
  `/payments` (Lot U). **Lot AF** : le formulaire n'est rendu qu'à un cycliste ou un admin (règle de
  `POST /reservations`) ; un visiteur reçoit « Se connecter pour réserver » (`/auth`, `state.from`). Le cycliste gère ses pass dans « Mes pass »
  (`/passes`) ; les textes de résiliation viennent de `src/lib/passCancel.ts` (seule une demande
  jamais payée s'annule tout de suite — Lot Z) et un pass sert `access_revoked` (booléen, sans motif). Le renouvellement automatique doit rester annoncé **avant** le paiement
  (fiche, `/pass`, CGU §5).
- **Prospects employeurs** (`server/src/routes/employerLeads.ts`, table `employer_leads`) :
  données personnelles de prospection, **jamais exposées publiquement** (le `POST` public
  répond toujours `201 { ok: true }`, sans écho), purgées après 3 ans sans contact. Emails
  échappés, objet fixe (aucune saisie publique dans un en-tête). Les exports CSV passent par
  `toCsv` (`csv.ts`), qui neutralise l'injection de formule. **Lot N** : l'accusé de réception ne
  reprend **aucun** texte saisi (relais de spam) et ne part qu'une fois par adresse et par 24 h.
  **Lot H2** : `source` = UTM de la première arrivée de la session (`src/lib/attribution.ts`, appelé
  dans `main.tsx`, `sessionStorage`), `source/medium/campaign` ≤ 50 car. ; une valeur UTM hors
  `[a-z0-9._-]` (email…) est écartée — jamais de donnée personnelle retenue ; sans UTM ⇒ `landing`.
  **Funnel hôtes** : `/devenir-hote` (`BecomeHost.tsx`) suit le même contrat (`routes/hostLeads.ts`, table
  `host_leads`, suivi admin `/admin/host-leads` aux étapes du pipeline commercial) ; son simulateur
  (`src/lib/hostRevenue.ts`) reprend la formule de `recordSale` et lit le taux de `GET /commission-settings`,
  jamais un taux en dur.
- **Organisations B2B (lot B)** : opérateur / employeur = `organizations.type` +
  `organization_members.role`, **lus en base à chaque requête**, jamais dans le token ni
  dans l'enum `Role` (`owner` reste l'hôte). Pas de table `Site` : un site est une
  conciergerie (`concierge_services.org_id`). `passes`, `organization_members` et
  `profiles.stripe_customer_id` sont couverts par `gdpr.ts` (Lot AH : le client Stripe est supprimé à
  l'effacement, `eraseStripeCustomer` ; une donnée gardée chez un prestataire s'y efface aussi). SIRET, TVA et email de facturation
  ne sont servis qu'aux rôles owner et billing (`serializeOrganizationForMember`, Lot W) — toute
  nouvelle route qui sert une organisation à un membre passe par elle. Toute route `/organizations/:id/*`
  passe par `requireOrgRole` (`middleware/orgRole.ts`) : non-membre ⇒ 404 (pas d'IDOR), rôle
  insuffisant ou organisation suspendue ⇒ 403 ; seul un owner nomme un owner, personne ne
  change son propre rôle, le dernier owner **actif** reste (Lot X : `lockMemberKeepingOwner`, compté
  sous verrou de la ligne `organizations` dans la transaction du retrait). La console opérateur (`routes/operator.ts`,
  C1) suit les mêmes règles et calcule chaque indicateur en une requête pour tous les sites
  (pas de N+1) ; l'équipe n'y est servie qu'aux owners et managers.
  **Invitations (Lot B, sécurité)** : on n'ajoute **jamais** un compte directement par son email.
  `POST /organizations/:id/invitations` (owner/manager, organisation `active`) crée une
  `organization_invitations` (14 j, 50 ouvertes au plus) et envoie un email ; la réponse est la
  même qu'un compte existe ou non (pas d'énumération, aucun nom). L'invité·e accepte ou refuse
  (`/organizations/invitations/:id/accept|decline`) depuis son profil
  (`OrganizationInvitationsCard`), avec un compte dont l'email **vérifié** est celui invité
  (sinon 404 / 403) ; prise atomique, usage unique (410). L'adresse invitée n'entre pas au
  journal d'audit ; invitations couvertes par `gdpr.ts` (export, effacement) et purgées 30 j
  après expiration (`purgeExpiredTokens`). **Lot X** : 3 invitations par adresse (toutes
  organisations) et 50 par organisation sur 24 h ⇒ 429, sans email (relais d'emails). **Lot AD** : une
  invitation ne s'accepte que si son **auteur** peut encore l'envoyer (`inviterStillEntitled` : membre, rôle qui
  invite ce rôle, compte actif ; relu sous le verrou de la ligne `organizations`), sinon elle est retirée (410) ;
  retrait ou baisse de rôle d'un membre ⇒ ses invitations ouvertes qu'il ne pourrait plus envoyer sont retirées.
- **Accès aux sites (lot C2)** : `access.ts` — QR = jeton **Ed25519** `{pass, site, exp, kid}` + code
  TOTP 30 s ; PIN = ce code tapé. **Aucun secret dans le QR** ; clés dérivées (HKDF) de `ACCESS_SECRET`
  (à défaut `JWT_ACCESS_SECRET`). Une entrée ne s'écrit **que** par `verifyAccess` (`access_entries`,
  `(pass_id, totp_counter)` unique = anti-rejeu) ; une entrée acceptée hors ligne est revalidée à la
  resynchronisation (`occurred_at`), jamais crue sur parole. Habilitation relue en base (hôte, admin,
  membre owner/manager/staff de l'organisation du site). `access_entries` est couverte par `gdpr.ts`.
  Front (C2b) : `src/lib/access.ts` refait ces calculs en WebCrypto ; `/acces` (cycliste) garde ses
  identifiants en `localStorage` pour présenter le pass sans réseau ; `/controle` (personnel) vérifie hors
  ligne avec le paquet du site, met l'entrée en file et la rejoue avec `occurred_at`. `signOut` efface ces
  secrets (`clearAccessSecrets`). Une décision hors ligne reste provisoire : le serveur tranche.
  **Lot Z** : `/controle` ne tient pour refus que 400/403/404/409 (une panne ⇒ décision hors ligne) ;
  `/acces` ne retire une carte que sur 404/409 (une panne garde la carte enregistrée).
  **Lot AF** : la synchronisation retire chaque entrée traitée de la file **stockée** (`removeQueued`),
  jamais en réécrivant une copie (une entrée accordée pendant la synchronisation resterait perdue) ; un 403
  (compte non habilité sur ce site : tablette partagée) garde l'entrée en file, sans refus. « Couper l'accès »
  n'est proposé que sur un site `canRevoke` (hôte, admin, owner/manager — `SITE_MANAGERS` du serveur).
  **QR lisible par l'appareil photo (Décision 3, iPhone)** : le QR de `/acces` encode un **lien**
  `buildQrUrl` → `<origine>/controle#qr=<jeton>` (jamais le jeton brut seul) ; l'appareil photo de tout
  téléphone l'ouvre. `/controle` lit le fragment (`location.hash`, à chaque changement), le retire de
  l'adresse, se place sur le site du pass (`qrSiteId`, non vérifié) et vérifie aussitôt ; tout ce qui est
  scanné ou collé passe par `parseQrInput` (jeton brut, `#qr=`, `?qr=` ; sinon « QR code invalide », sans
  appel). Le jeton reste dans le **fragment** : jamais envoyé au serveur ni dans ses journaux. Sans compte ni
  paquet hors ligne, redirection vers `/auth` avec `state.from` (lien complet) ; `Auth.tsx` y revient après
  connexion (`returnPath` : chemin interne seulement, anti-redirection ouverte). Pas de bibliothèque de
  scan : `BarcodeDetector` (`QrScanner`) reste un confort Chrome/Edge, jamais le seul chemin ; PIN inchangé.
  **Clé PIN versionnée (Lot K)** : tout départ d'un détenteur de la clé PIN d'un site (membre
  `owner`/`manager`/`staff` retiré ou parti, rôle passé à `billing`, compte effacé, site détaché) appelle
  `rotateSitePinKeys` (`access.ts`, table `site_pin_key_rotations`, ajout seul, tracé `access.pin_key_rotate`) ;
  une entrée se vérifie avec la version en vigueur à son heure (`pinKeyVersionAt`). Tout nouveau chemin qui
  retire l'accès du personnel à un site doit roter sa clé. **Lot AD** : la suspension d'un compte (ses sites d'hôte et
  ceux où son rôle reçoit la clé, `pinKeySiteIdsOfUser`) ou d'une organisation rote aussi ; `/controle` retire le
  paquet d'un site sur un 403/404 (`dropBundle`), jamais sur une panne. Clé PIN du personnel = risque accepté
  (`THREAT_MODEL.md`).
- **Commission** écrite côté serveur au **paiement**, avec le taux actif
  (`commission_settings`). Split : `commission_amount` (plateforme),
  `owner_payout_amount` (net owner).
- **Remboursements** : une seule écriture, `recordRefund` (`server/src/refunds.ts`), pour
  l'annulation, le litige, le remboursement admin et le webhook (`stripeSync.ts`) — statut de
  paiement, commission et grand-livre dans la même transaction, après l'appel Stripe.
  Annulation tardive : frais partagés **au prorata** (part plateforme en `cancellation_fee`) ;
  il reste quelque chose d'acquis ⇒ `partially_refunded` (jamais `refunded`), reçu conservé.
  Part hôte déjà versée ⇒ `clawbackOwnerShare` la reprend sur le transfert Stripe du lot
  **avant** le remboursement (idempotent) ; refus Stripe ⇒ 409, rien n'est émis.
  Tout `stripe.refunds.create` de l'application porte `metadata: APP_REFUND_METADATA` : sans
  cette marque, le webhook `charge.refunded` le prendrait pour un remboursement externe.
  Une commission remboursée sort de son lot non versé (lot recalculé) : un lot ne verse
  jamais un montant figé avant le remboursement.
  **Lot A** : tout remboursement de réservation émis par l'application passe par
  `refundReservation` (`refunds.ts`) — verrou de la réservation (`lockReservation`, mêmes clés
  que `stripeSync.ts`), relecture et calcul sur l'état frais, reprise, `stripe.refunds.create`
  avec une clé d'idempotence dérivée de l'état (`refund_<id>_<acquis>_<montant>`), puis
  `recordRefund`, dans une seule transaction : deux clics ⇒ un seul remboursement (le second
  reçoit 409), et un nouvel essai après une écriture échouée retombe sur le même remboursement.
  **Lot AB** : une erreur Stripe se classe par `stripeOutcomeUnknown` (`stripeErrors.ts` : coupure,
  5xx, 409, 429 = résultat **inconnu**) ; sur un résultat inconnu après la reprise de la part hôte,
  la reprise est **gardée** (`keepOrGiveBackClawback`, table `pending_clawbacks`, 502 « réessayez »)
  et tranchée par `resolvePendingClawbacks` (tâche des rappels) — jamais rendue sur un doute ; une
  reprise rendue ne rejoue pas sa clé (`…_r<n>`). **Lot AG** : la reprise elle-même suit la même
  règle — refus certain ⇒ 409, résultat inconnu ⇒ relue (`listReversals`) ou 502 « réessayez »
  (`CLAWBACK_OUTCOME_UNKNOWN_MESSAGE`), jamais « refusée » ; le webhook (`tryClawback`) laisse
  remonter ce 5xx (Stripe relivre). Un virement de retour porte le groupe `clawback_return_<reprise>`,
  cherché avant tout retour ou réutilisation (`clawbackReturnTransfer`) : une reprise rendue n'est
  jamais réutilisée ni rendue deux fois, même si son marquage a échoué.
  Ne jamais rappeler `stripe.refunds.create` hors de ce chemin (seul `refundOverstay` a le sien,
  sous les mêmes verrous — Lot M ; Lot T : refus Stripe ⇒ reprise rendue par `giveBackClawback`,
  sans PaymentIntent connu ⇒ 409 avant toute reprise). **Lot T** : un remboursement total d'une
  réservation `in_progress` la laisse en cours (seule une annulation pose `cancelled`) ; après une
  annulation, tout remboursement ultérieur sort de `cancellation_fee`, jamais de `platform_commission`. **Lot M** : le remboursement tient aussi la commission et son lot
  (`lockSaleRows`) pendant l'appel Stripe ; ordre des verrous **toujours** réservation → lot →
  commission → pénalité (`lockPayoutRow`, `lockSaleRows`, `lockPenaltyRows`), sinon interblocage.
  La référence au grand-livre porte l'id Stripe (`RES-xxxxxxxx/re_…`, `appRefundReference`) : un
  remboursement de l'application émis mais jamais écrit est rattrapé par `syncExternalRefunds` ;
  un remboursement d'orphelin porte `kind: 'orphan'` et n'est jamais rattrapé. **Lot Y** : ce
  rattrapage attend `APP_REFUND_GRACE_MS` (30 min) — le nouvel essai de l'application retrouve
  son remboursement par la même clé et l'écrit avec son sens —, puis `recoverUnwrittenAppRefunds`
  (tâche des rappels) l'écrit et alerte ; le client Stripe a un délai de 20 s et un nouvel essai
  (`STRIPE_TIMEOUT_MS`, `stripe.ts`) pour tenir dans les transactions de 60 s. Un remboursement
  refusé par la banque (`refund.failed`) alerte une fois (`onRefundFailed`), sans contre-passation.
  Un remboursement total n'annule qu'une réservation `pending`/`confirmed`.
  Avec Stripe, une réservation payée sans PaymentIntent n'est jamais remboursée au seul
  grand-livre (409). **Période de pass** (`pass_id`) : ni annulation, ni annulation par l'hôte,
  ni remboursement admin, ni litige avec remboursement (409, `assertNotPassPeriod`) — le pass se
  résilie (seule exception : la rétractation, Lot AM) ; un remboursement fait dans Stripe sur sa facture est écrit par `stripeSync.ts`, qui
  retrouve la période par `invoicePayments` → `stripe_invoice_id`. Une écriture venue de Stripe
  (remboursement, contestation) sur une commission dont le lot est `processing` lève une erreur
  transitoire : le webhook répond 5xx et Stripe rejoue après le versement.
- **Rôle admin** : jamais auto-attribué depuis le client. `admin` exige
  `ADMIN_SIGNUP_CODE` (variable serveur, comparé à temps constant — `sameToken`, Lot AH) **et** est **désactivé en production** par défaut
  (`ADMIN_SIGNUP_ENABLED`, opt-in). Provisionner les admins hors-bande (seed).
- **Consentement RGPD** : `/auth/signup` exige `acceptTerms: true` (case non pré-cochée côté
  UI ; Lot AK, D6 : la même case certifie « 18 ans ou plus », déclaratif, sans pièce d'identité). Le serveur horodate lui-même le consentement (`users.terms_accepted_at`) et y associe
  sa constante `TERMS_VERSION` (`server/src/routes/auth.ts`) — le client ne choisit jamais la
  version. Bumper `TERMS_VERSION` à chaque modification de `src/pages/Terms.tsx` /
  `src/pages/Privacy.tsx`, **et** sa copie `src/lib/legalTexts.ts` (version + date affichées,
  formulaire type de rétractation R221-1 ; comparées par `legalTexts.test.tsx` — Lot AN). Les CGU
  portent D1–D8 (`RELECTURE_JURIDIQUE.md` § 2 ter) : jamais de plafond d'indemnisation opposé au
  cycliste ; les minimums d'assurance s'y lisent dans `INSURANCE_MINIMUMS`.
- **Suspension de compte** : `users.is_active` (admin). `authenticate` vérifie l'état à
  chaque requête — la suspension coupe l'accès immédiatement, sans attendre l'expiration
  de l'access token ; `login` et `refresh` renvoient 403 et les refresh tokens sont
  révoqués. Un admin ne peut pas se suspendre lui-même.
- **Droits RGPD** : `GET /profiles/me/export` (accès/portabilité) ne doit **jamais** inclure
  de secret (hash, secret TOTP, jetons). `DELETE /profiles/me` **anonymise** (`server/src/gdpr.ts`)
  au lieu de supprimer : les lignes comptables référencent l'utilisateur et doivent survivre.
  Toute nouvelle table contenant des données personnelles doit être ajoutée aux deux fonctions.
  **Lot S** : l'export rend aussi `sessions` (sans jeton), `audit_log` (sans métadonnées) et la
  facturation des organisations (rôles owner/billing) ; l'effacement vide le motif de remise des
  pénalités, les motifs de rejet/capacité de ses sites, nom et ville des fiches fermées ou
  supprimées au journal (`eraseSiteAuditText`), les motifs de sanction d'un site repris et les
  tentatives de connexion sur son adresse ; une organisation dont il est le seul membre est
  suspendue, email de facturation effacé (SIRET/TVA aussi, sauf facture émise).
  **Lot W** : export et effacement couvrent les motifs de capacité et de blocage **saisis par la
  personne** (`capacity_audit_log.changed_by`, `capacity_blocks.created_by`), même sur un site repris
  (le flux iCal publiait le motif d'un blocage) ; l'export ne rend pas l'IP des tentatives de
  connexion échouées (`auth.login_failed` / `auth.account_locked` : peut-être un tiers).
  **Lot AL** : export de `host_info`, `insurance_certificates`, `content_reports` ; à l'effacement, la
  déclaration d'un ancien hôte va dans `erased_account_archives.tax_data`, ses attestations et leurs
  fichiers sont supprimés, ses signalements détachés.
  **Lot AD** : l'export rend les décisions prises **sur** la personne (`decisions_about_me` : suspension, rôle,
  coupure de ses pass, modération et sanctions de ses sites, remise de ses pénalités, rôle ou retrait dans une
  organisation ; motif et rôles seulement, jamais l'auteur).
  **Lot X** : l'export rend aussi les verrouillages posés sur son adresse (`auth.account_locked`
  sans acteur) ; l'effacement vide tout `billing_email` d'organisation égal à son adresse.
  **Lot N** : l'effacement retire aussi le **motif** des lignes d'audit qui visent la personne
  (`user.suspend`/`user.reactivate`, `access.revoke`/`access.restore` de ses pass ; pour un hôte,
  sanctions de ses sites et `penalty.waive`) ; refusé (409) au **dernier owner** d'une organisation
  qui a d'autres membres.
  L'effacement vide aussi les textes libres (demandes particulières, motif et décision des
  litiges, motif des remboursements admin au journal — Lot G) et retire IP et email des lignes d'audit de la personne — seule exception au
  journal « ajout seul ». Il est refusé (409) sous réservation, pass ou litige en cours, et
  (Lot F) tant que des revenus restent à verser à l'hôte (commission `pending`/`on_hold`, lot
  `pending`/`processing`/`failed` : `stripe_account_id` serait vidé) ou qu'un dépassement est impayé.
  **Hôte effacé** : chaque fiche est fermée (`concierge_services.deleted_at`, nom « Site fermé »,
  adresse, coordonnées, description, équipements vidés) et ses photos supprimées du stockage
  (`deleteImage`, `storage.ts`) — sauf un site d'organisation repris par un autre membre `owner`
  (`concierge.transfer`). Une fiche fermée répond **410** (`assertSiteNotClosed`, `sanctions.ts`) sur
  le détail, la réservation, le pass, la disponibilité, et ne se modifie plus, admin compris ;
  toute nouvelle route publique d'un site doit la tester. L'identité légale de l'hôte va dans
  `erased_account_archives` (accès admin tracé `legal_archive.read` ; 6 mois / 10 ans, purgée par
  `retention.ts`) : jamais dans une réponse publique. Effacement refusé (409) si un cycliste a un
  pass en cours sur une fiche à fermer.
  **Conservation** (`retention.ts`, planificateur quotidien + `POST /admin/retention/run`, tracé
  `retention.run`) : jetons expirés depuis 30 jours supprimés ; passages sur les sites
  (`ACCESS_ENTRY_RETENTION_DAYS`, plancher 8 j = resynchronisation hors ligne + 1) et IP/email du
  journal d'audit (`AUDIT_PERSONAL_DATA_RETENTION_DAYS`) purgés au-delà de la durée fixée — **Lot AK
  (D5)** : 90 j et 365 j par défaut (0 coupe). Comptes inactifs (`inactivity.ts`) : `last_active_at`
  noté par `markActive` (connexion, inscription, rafraîchissement) ; avertissement par email 30 j avant
  `INACTIVE_ACCOUNT_RETENTION_DAYS` (1095 ; 0 ou ≥ 365), posé seulement si l'email est parti ; puis
  `anonymizeUser` (mêmes refus ; pénalité due ⇒ gardé ; jamais un admin), tracé `user.inactive_erase`.
  Une nouvelle donnée à durée limitée s'y ajoute.
- **Emails** : toute donnée utilisateur interpolée dans le HTML d'un email doit passer par
  `escapeHtml` (`server/src/email.ts`) — anti-injection HTML/phishing. `sendEmail` renvoie `true`
  seulement si l'email est parti (Lot E) : une écriture qui ne vaut que par l'email (date d'une
  mise en demeure de dépassement ou de pénalité) attend ce `true`, sinon elle est rendue et
  refaite au passage suivant. En production, `RESEND_API_KEY` et un `EMAIL_FROM` vérifié sont
  exigés au démarrage (`assertProductionEmail` ; `ALLOW_MOCK_EMAILS=true` pour une démo).
- **Démarrage en production (Lot E)** : le serveur compilé refuse de démarrer sans `NODE_ENV`
  (`resolveNodeEnv`, `env.ts`) — absent, tous les garde-fous ci-dessous seraient coupés ;
  `CORS_ORIGIN` et `APP_URL` en https public (`assertProductionUrls`). **Lot R** : le compilé
  refuse aussi `development`/`test` sans `ALLOW_NON_PRODUCTION=true` (un `.env` recopié de
  `.env.example` ; sous systemd, `EnvironmentFile=` l'emporte sur `Environment=`) ; un
  `ADMIN_SIGNUP_CODE` faible avec l'inscription admin ouverte (`assertProductionAdminSignup`) et
  un stockage des preuves public (`assertEvidenceStorage`, tous environnements) bloquent le
  démarrage. Toute nouvelle configuration dangereuse se refuse au démarrage, pas au premier usage.
  `RUN_SCHEDULERS=false` coupe les tâches périodiques d'une instance (multi-instances : une seule
  les garde). **Lot V** : chaque tâche est un passage exporté (`runPayoutCycle`, `runReminderCycle`,
  `runPendingExpiryCycle`, `runRetentionCycle`) que le planificateur **et** la voie cron externe
  `POST /api/jobs/:job` (jeton `CRON_TOKEN`, jamais un jeton de personne ; vide ⇒ 404 ; faible ⇒
  démarrage refusé en production, `assertProductionCronToken`) appellent tels quels — jamais une
  copie du passage dans une route. **Lot AA** : un seul verrou par tâche (`tryAcquireJob` / `runExclusive`,
  `scheduler.ts`) pour le planificateur, le cron et les passages manuels admin (409) ; intervalles validés au
  démarrage (`intervalMs` : 0 ou 1 s à 24,8 j) ; clé Stripe `sk_live_` exigée en production (test ⇒
  `ALLOW_MOCK_PAYMENTS`) ; `CORS_ORIGIN` = origine seule. **Lot AE** : toute variable numérique passe par `numberEnv`
  (`env.ts` : entier, bornes, refus au démarrage — jamais un `Number(process.env…)` nu) ;
  `TRUST_PROXY=true` refusé en production (`assertProductionTrustProxy`) ; **Lot AJ** : durées des jetons
  (`<n><s|m|h|d>`, `durationMs`), `REFRESH_COOKIE_SAMESITE` et `STORAGE_DRIVER` vérifiés au démarrage
  (`assertConfigFormats`), `METRICS_TOKEN` faible refusé en production ; clients S3 avec délai (`s3ClientOptions`) ;
  la liste « prêt pour la mise en ligne » (`productionReadiness`) rejoue toute garde nouvelle ; les scripts lisent
  le `.env` par `scripts/env-file.sh` (jamais exécuté) ; tout appel à un service
  externe a un délai (`EMAIL_TIMEOUT_MS`, `PUSH_TIMEOUT_MS`) ; une erreur Prisma hors P2002/P2025 est
  journalisée (`db_error`), P2024/P2028 ⇒ 503, P2034 ⇒ 409 (`TRANSIENT_DB_ERRORS`) ; une réservation
  que l'expiration laisse de côté attend `expiry_retry_at` (10 min) ; une recherche par suffixe ou
  en minuscules utilise son index d'expression (`ledgerRefundWritten`, `lower(email)`) ; un build front
  sans `VITE_API_URL` est refusé ; `deploy-release.sh` est verrouillé et se rétablit si `/api/ready`
  échoue ; sauvegarde/restauration passent par `scripts/pg-url.sh` (mot de passe en `PGPASSWORD`). `PENDING_RESERVATION_TTL_MINUTES=0` n'arrête que l'expiration des
  réservations, pas la clôture des pass impayés. Les tâches périodiques
  passent par `scheduleJob` (`scheduler.ts`) : premier passage peu après le démarrage (sauf les
  versements), jamais deux passages simultanés, attendues à l'arrêt (`stopSchedulers`) ;
  `REMINDER_INTERVAL_MS` vaut 1 h par défaut (relances, recouvrement, prescription). Tout flux
  SSE s'enregistre par `trackStream` (`events.ts`) pour être fermé à l'arrêt.
- **Paiement** : le mode mock (sans `STRIPE_SECRET_KEY`) n'est autorisé qu'en dev/test.
  En production, le serveur **refuse de démarrer** sans clé Stripe (`assertProductionPayments`,
  `server/src/env.ts`) ; `ALLOW_MOCK_PAYMENTS=true` est l'opt-in explicite pour une démo.
  Avec une clé Stripe, il exige aussi `STRIPE_WEBHOOK_SECRET` (`whsec_…`) : sans lui le
  webhook répond 200 sans rien traiter (renouvellements de pass, remboursements, litiges).
  Une réservation `cancelled` ou `refunded`/`partially_refunded` **ne peut plus être payée**
  (409) : ne jamais ressusciter une réservation via le settlement.
- **Stripe Connect (Lot L)** : le webhook accepte la signature de `STRIPE_WEBHOOK_SECRET`
  (plateforme) **ou** de `STRIPE_CONNECT_WEBHOOK_SECRET` (endpoint « comptes connectés ») ; d'un
  compte connecté (`event.account`), seul `account.updated` est traité. Le cache
  `profiles.payouts_enabled` (= `connectAccountReady` : `payouts_enabled` et capacité `transfers`
  active) est relu chez Stripe par `refreshConnectAccount` (`connect.ts`) tant qu'il dit « pas
  prêt » : `GET /payouts/connect/status` et `disburse` avant de refuser un lot. Jamais
  d'activation sans réponse de Stripe. `ACCESS_SECRET` est **obligatoire** en production.
- **Versements** : `processPayout` est **idempotent** — claim atomique
  (`pending|failed → processing`), clé d'idempotence Stripe `payout_<id>`, `stripe_transfer_id`
  persisté avant la finalisation ; un lot dont le montant ne correspond plus à ses commissions est
  recalculé avant le virement (`payoutMatchesCommissions`, Lot M) ; un lot à 0 € se finalise sans virement (Lot T) ; la clé change après un refus certain
  (`payout_<id>_<n>`, `transfer_key_attempt`, Lot Y), jamais pour la reprise d'un essai au résultat inconnu. `runPayouts` rattache les commissions avec une garde
  `payoutId IS NULL` et supprime un lot vide. Ne jamais écrire un versement sans passer par
  ces deux fonctions. Une commission ne passe `paid` **que** par `processPayout` : pas de route
  de marquage manuel (retirée, P1-13). **Lot Q** : `cancelPayout` verrouille le lot et refuse (409)
  un lot en cours ou dont un virement est connu ; une erreur Stripe au résultat inconnu
  (`transferOutcomeUnknown` : coupure, 5xx) laisse le lot `processing`, et sa reprise (après 10 min,
  `resumeStalePayouts` dans la tâche des versements) cherche d'abord le virement par
  `transfer_group = payout_<id>`. **Lot AB** : ce virement est cherché avant **tout** essai (lot en
  attente, échoué ou repris), une 409/429 au virement laisse le lot `processing`, et `cancelPayout`
  refuse un lot dont Stripe connaît un virement ; `runPayouts` ne crée aucun lot tant que Stripe a un
  virement de lot inconnu de la base (`assertNoUnknownTransfers`, base restaurée) — l'admin le
  reconnaît après rapprochement (`/payouts/unknown-transfers`, `UnknownTransfersCard`). Une reprise de la part hôte suivie d'un remboursement refusé est
  rendue (`returnClawback`) ; une reprise se décide toujours sous verrou, après la garde « déjà
  écrite » (contestations comprises) ; `acquiredAmount` vaut 0 sur une commission `refunded`.
  **Lot AC (décision M3)** : `runPayouts` ne rattache une commission qu'une fois la prestation rendue
  (`serviceRenderedWhere` : fin du créneau passée, réservation `completed`/`cancelled`) ; une période
  de pass et un dépassement sont versés dès leur paiement. Les tests de versement passent les
  créneaux dans le passé (`endServices`, `test/helpers.ts`). Une contestation gagnée ne dégèle que
  sous verrou, depuis `on_hold`.
- **Conformité de l'hôte et signalements (Lot AL, D1/D3)** : `hostCompliance.ts`. L'hôte déclare sa qualité
  (`profiles.host_status` : `professional` — raison sociale, SIRET à clé de Luhn, TVA — ou `individual` — date
  de naissance majeure, NIF, nom du profil —, adresse ; `PUT /profiles/me/host-info`) : **seule la qualité**
  est publique (`host_status` de la liste et de la fiche, `HostStatusBadge` avec la mention sur le droit de la
  consommation, `src/lib/hostStatus.ts`). Attestation d'assurance (`insurance_certificates`) en stockage
  **privé** (`putEvidence`, PDF vérifié par sa signature, image ré-encodée), jamais d'URL ; vérifiée par un admin
  (`/compliance/insurance/:id/accept|reject`, passage conditionnel) ; rappels J-30 et échéance
  (`sendInsuranceExpiryNotices`, date posée seulement si l'email est parti). `HOST_COMPLIANCE_REQUIRED` (vrai
  par défaut et obligatoire en production) : `POST /concierges/:id/approve` ⇒ 409 sans statut complet ni
  attestation acceptée en cours de validité (`assertHostCompliant`). Montants minimaux `INSURANCE_MINIMUMS`
  copiés dans `src/lib/insurance.ts` (`lotALSync.test.ts`). Export DAC7 `GET /compliance/dac7?year=`
  (tracé ; hôte effacé lu dans `erased_account_archives.tax_data`). Signalements DSA (`content_reports`,
  `routes/reports.ts`) : avec ou sans compte (adresse exigée sans compte), accusé à texte fixe, file admin
  `/admin/conformite` **sans l'adresse du signalant**, décision motivée notifiée (signalant ; auteur si mesure
  prise), texte et adresse purgés un an après la décision (`purgeDecidedReports`). Motifs `REPORT_CATEGORIES`
  copiés dans `src/lib/contentReports.ts`. Critères de classement publiés : `/classement`
  (`RankingCriteria.tsx`) — à tenir alignés sur l'ordre de `GET /concierges` et `src/lib/discovery.ts`.
- **Avis publics** : `GET /reviews` ne doit **jamais** exposer l'email (ni aucune donnée
  personnelle) du cycliste — seulement `cyclist_name` et le contenu de l'avis. **Lot AD** : liste et
  statistiques d'une fiche fermée ⇒ 410, site inconnu ⇒ 404 ; pas de nouvel avis sur une fiche fermée. **Lot N** : ni
  `cyclist_id` ni `reservation_id` (`serializePublicReview`) ; `is_mine` (jeton facultatif,
  `optionalAuth`) dit au lecteur si l'avis est le sien. Suppression d'un avis par un admin tracée
  (`review.delete`, sans le texte). Paginé (Lot G :
  `limit` ≤ 100, 50 par défaut, plus récents d'abord ; total par `/reviews/stats`).
- **Fiche publique (Lot G)** : `serializeConcierge` n'expose ni `owner_id`, ni `approved_by`, ni
  `rejection_reason` — réservés à `serializeConciergeForHost` (routes de l'hôte et de l'admin).
  `GET /concierges` est plafonné (`PUBLIC_SITES_MAX`). Exports CSV : `exportTooLarge` (`csv.ts`)
  refuse (413) au-delà de 20 000 lignes, jamais de fichier tronqué ; l'export des prospects est
  tracé (`lead.export`), celui du journal d'audit aussi (`audit.export`, Lot N : 413 au-delà du
  plafond, période invalide 400).
- **Décisions de l'hôte** (`routes/reservations.ts`, `docs/business/DECISIONS_JURIDIQUES.md`) :
  `POST /reservations/:id/owner-cancel` (hôte du site ou admin, motif) rembourse **tout** ce
  qui reste acquis, commission comprise — jamais de frais retenus sur un service non rendu.
  `POST /reservations/:id/no-show` (note, photo facultative) n'est possible qu'après le délai de grâce (2 h ; 24 h
  au-delà de 24 h réservées), jamais sur une période de pass, et ne retient que `noShowFee`
  (plafonné, jamais plus que le montant payé) ; le solde est remboursé et la commission ne
  porte que sur les frais. Les deux passent par `recordRefund` (`cancellation: true`,
  `prorata`), tracent `reservation.owner_cancel` / `reservation.no_show` et préviennent le
  cycliste. `cancellation_reason` est un texte libre : couvert par `gdpr.ts`.
  **P1-11** (`server/src/noShow.ts`) : le constat exige `NO_SHOW_CONTACTS_REQUIRED` (2)
  tentatives de contact tracées depuis l'heure de début (`POST /reservations/:id/contact-attempts`,
  table `no_show_contacts` — `note` couverte par `gdpr.ts` ; canal `email` envoyé par la
  plateforme). **Place relouée** : `creditNoShowRelets` (après paiement, tâche des rappels)
  rend au cycliste absent ce qu'une réservation payée **après** le constat rapporte sur le
  créneau abandonné (Lot AC : une période de pass seulement si le pass est souscrit après le constat), si le site était complet (`peakPaidOccupancy`), plafonné aux frais ; une
  ligne `no_show_relets` par réservation qui reloue (unique), non-présentation prise
  (`relet_claimed_at`), remboursement par `recordRefund({ fromCancellationFee: true })`.
  **Photo du constat (Décision 2)** : `/no-show` accepte en multipart une photo **facultative**
  (`photo`, JPEG/PNG, 5 Mo) avec `attestation=true` (ni personne, ni plaque, ni vélo d'un tiers),
  ré-encodée par sharp (EXIF/GPS retirés) puis rangée **en privé** (`evidence.ts` :
  `EVIDENCE_DIR`, jamais sous `UPLOAD_DIR` ; driver s3 ⇒ `EVIDENCE_S3_BUCKET` distinct et privé).
  Sans photo, `noShowFee(..., { photo: false })` plafonne les frais à la première heure (≤ 24 h)
  ou au premier jour ; avec photo, barème complet. Aucune décision automatique. Colonnes
  `no_show_photo_key` (jamais servie : l'API expose `no_show_photo` booléen et
  `no_show_photo_at`), lecture en flux `GET /reservations/:id/no-show-photo` (hôte du site ou
  admin, `private, no-store`), purge 30 jours après le constat ou la clôture d'un litige
  (`purgeNoShowPhotos`, `retention.ts`, tâche quotidienne) ; supprimée à l'effacement du
  cycliste (`gdpr.ts`). Front : champ photo + attestation dans `HostDecisionDialog.tsx`
  (`src/lib/noShowPhoto.ts`), consultation admin dans `AdminDisputes.tsx`
  (`NoShowPhotoButton.tsx`).
  Front : boutons dans l'agenda de l'hôte (`OwnerAgenda.tsx` + `HostDecisionDialog.tsx`,
  `ContactAttemptDialog.tsx`) ;
  `src/lib/hostDecisions.ts` reprend les conditions du serveur pour n'offrir que ce qu'il
  acceptera — toute règle modifiée côté serveur doit l'être aussi là.
- **Pénalité de l'hôte** (`server/src/penalties.ts`, table `host_penalties`) : due quand l'hôte
  lui-même annule une réservation **payée** (pas un admin, pas une impayée) ; barème dans les
  réglages plateforme (`host_cancel_penalty_rate/min/max`). **Base (Lot I)** : ce qui reste
  payé à l'annulation (`acquiredAmount`, relu sous verrou dans `refundAndClose`), jamais le
  montant initial ; la réservation expose `acquired_amount`, lu par `hostPenaltyEstimate`
  (`src/lib/hostDecisions.ts`). **Jamais** prise sur le
  remboursement du cycliste. Elle se compense sur les versements, **en plusieurs fois** si un
  lot ne suffit pas : `runPayouts` en rattache une part (`attachPenalties`,
  `host_penalties.offset_amount`, le lot garde toujours `MIN_NET_PAYOUT` = 1 €),
  `processPayout` écrit chaque part (`settlePenaltyOffsets` → `host_penalty_offsets`, ajout
  seul) et le grand-livre (compte `host_penalty`) ; soldée ⇒ `settled`. Un lot non versé se
  recalcule par `recomputePayout`, jamais à la main. Remise par un admin du **reste dû** :
  `POST /penalties/:id/waive` (tracée `penalty.waive`, parts versées conservées).
  `payouts.amount` est le **net viré** ; la somme des parts hôte est `amount + penalty_amount`.
- **Dépassement (P1-8)** (`server/src/overstay.ts`) : le check-out écrit `overstay_amount` /
  `overstay_hours` et **ne modifie jamais `total_amount`** (le montant payé, celui du reçu).
  Barème `overstayCharge` : 15 min de tolérance, puis l'heure entamée depuis l'heure de fin au
  tarif horaire, plafonné au tarif journalier (×7 au-delà de 24 h réservées) ; **jamais** sur
  une période de pass. Le dû (`overstay_status = pending`) se règle par un **paiement séparé**
  (`/payments/:id/overstay/intent|confirm`, PaymentIntent `metadata.kind = 'overstay'`) ; seul
  `settleOverstay` (claim atomique `pending → paid`) écrit la vente, par `recordSale`
  (`kind: 'overstay'`, référence `OVS-…`). Cette commission porte `overstay_reservation_id`
  (`reservation_id` nul) : tout lecteur de commissions passe par `saleInclude` / `saleOf` /
  `salesOfSites` (`settlement.ts`). Le vélo est rendu même impayé (pas de rétention). Abandon :
  `POST /reservations/:id/overstay/waive` (hôte ou admin, motif, tracé `overstay.waive`,
  paiement ouvert annulé avant). Impayé : relances à J+3 et J+10 (`sendOverstayReminders`,
  tâche des rappels ; claim atomique sur `overstay_reminders`), jamais de blocage. **Lot Y** : un
  paiement de dépassement abouti après l'abandon ou la prescription est rendu en entier
  (`refundOrphanOverstayPayment`) ; `/intent` (réservation ou dépassement) dont le PaymentIntent a
  déjà abouti règle sur place et répond 409, jamais un second paiement. Remboursement
  (admin) : `POST /payments/:id/overstay/refund` → `refundOverstay` → `recordRefund({ sale:
  'overstay' })` — ne change que `overstay_status` (`partially_refunded` / `refunded`). Les
  remboursements d'un dépassement ont une référence `OVS-…` : toujours passer par
  `saleRefundWhere(id, sale)` pour sommer ceux d'une vente. Le webhook (`stripeSync.ts`) route
  remboursements et contestations vers la vente du PaymentIntent (réservation ou dépassement).
  Textes : le dépassement se règle **à part** et ne s'ajoute jamais au montant de la réservation
  (`src/lib/overstayTexts.test.ts`, Lot AF ; `Terms.tsx` attend la relecture juridique).
  Front : `src/lib/overstay.ts` reprend le barème — le modifier des deux côtés ; suivi admin
  `AdminOverstaysCard` (page Commissions).
- **Recouvrement et sanctions** (`docs/business/DECISIONS_JURIDIQUES.md` §7) : aucune mesure
  ne vise un utilisateur qui n'a pas accepté les CGU qui la prévoient — toujours tester
  `acceptedSanctions(user.termsVersion)` (`server/src/terms.ts`, `SANCTIONS_TERMS_VERSION`) ;
  une nouvelle version (`TERMS_VERSION`) est présentée à la connexion (`TermsUpdateDialog`,
  `POST /auth/accept-terms`). **Dépassement** : la relance de J+10 vaut mise en demeure
  (`overstay_formal_notice_at`, posée seulement si les CGU sont acceptées) ; 8 jours après,
  `assertNoOverstayRestriction` refuse `POST /reservations` et `POST /passes` (403) jusqu'au
  paiement ; prescription à 2 ans (`writeOffPrescribedOverstays`, `overstay.write_off`).
  **Pénalité** (`penaltyRecovery.ts`) : facturée après 60 jours sans versement ou à la
  fermeture du compte (`DELETE /profiles/me` ⇒ 409), payable en ligne
  (`/penalties/:id/payment/*`, PaymentIntent `metadata.kind = 'penalty'`) ; seul
  `settlePenaltyPayment` la solde, au **montant encaissé** (`amountReceived` : moins que le dû ⇒
  rien n'est soldé, plus ⇒ excédent tracé ; Lot M) ; **Lot AC** : un paiement abouti passe par
  `onPenaltyPaymentSucceeded` — pénalité remise, soldée autrement, inconnue, ou paiement
  insuffisant ⇒ rendu en entier (`refundOrphanPenaltyPayment`, `penalty.orphan_refund`, admins alertés) ; une pénalité restée dans un lot
  `pending`/`failed` en est détachée pour être facturée (`invoicePenalty`, Lot Y) ; le PaymentIntent est ouvert et marqué sous le
  verrou qui la sort de son lot (`preparePenaltyPayment`) ; **Lot T** : le lot quitté n'est recalculé
  qu'après ce marquage (sinon il la rattachait : compensée **et** payée), et un paiement ouvert depuis
  24 h sans aboutir est relu chez Stripe puis annulé et libéré (`releaseAbandonedPenaltyPayments`,
  `payment_started_at`, tracé `penalty.payment_released`) : la pénalité redevient compensable (grand-livre `host_payment` + `host_penalty`, compté dans
  la réconciliation) ; une pénalité en paiement direct n'est plus rattachée à un lot ; à
  l'échéance, mise en demeure et `assertNoPenaltyBlock` sur `POST /concierges`.
  **Annulations répétées** (`sanctions.ts`) : pénalités non remises par site sur 90 jours ;
  avertissement automatique à 2 ; procédure, suspension (30 j, `suspended_until`) et levée
  sont des **décisions admin** motivées (`/concierges/:id/sanction-notice|suspend|unsuspend`,
  7 jours d'observations), jamais automatiques. Un site suspendu refuse réservations et pass
  (`assertSiteBookable`) et sort de la liste publique ; son motif n'est servi qu'à l'hôte et
  aux admins (`serializeConciergeForHost`).
- **Départ d'un membre d'organisation (Lot N)** : les sites dont il est l'hôte quittent
  l'organisation avec lui (`orgId` à null, `organization.site_detach` motif `member_left`, clé PIN
  renouvelée) — son ancienne équipe ne garde aucune main sur eux.
- **Début d'une réservation** : jamais dans le passé — `POST /reservations` refuse (400) un début
  antérieur à maintenant − `RESERVATION_START_TOLERANCE_MINUTES` (15 min), constante reprise par
  `src/lib/reservationStatus.ts` pour le formulaire (à modifier des deux côtés). **Lot AG (décision
  M1)** : passé ce même délai après le début, le cycliste n'annule plus une réservation **payée**
  (`cyclistCancelClosed`, 409, revérifié sous verrou ; un admin garde la main, une impayée reste
  annulable) — une absence est une non-présentation ; le front retire « Annuler »
  (`cyclistCancelClosed`, `src/lib/reservationStatus.ts`). Les tests qui ont
  besoin d'un créneau commencé le reculent en base (`startedAgo` côté serveur,
  `moveReservationStart` en e2e, via `psql`).
- **Cycle réservation** : `pending` → (paiement) `confirmed` → (check-in) `in_progress`
  → (check-out) `completed` ; `cancelled` possible depuis `pending`. **Lot F** : check-in sous
  `lockReservation` (même verrou que les remboursements), code pris par `updateMany`
  (`is_validated = false`) et réservation `confirmed` + payée exigée, sinon 409 ; check-out
  conditionnel (`in_progress`). Litiges : un seul ouvert par réservation (index unique partiel,
  P2002 ⇒ 409), rejet conditionnel, arbitrage sous verrou de la ligne ; déjà tranché ⇒ 409. Annuler une réservation impayée
  annule d'abord son PaymentIntent ouvert (en cours ⇒ 409) ; le règlement ne passe `paid` que
  par un passage conditionnel (une annulation concurrente gagne). Un paiement abouti malgré
  tout sur une réservation annulée jamais réglée est rendu en entier par le webhook
  (`refundOrphanPayment`, sans écriture, admins alertés, audit `payment.orphan_refund`). Une réservation `pending`
  jamais payée est annulée après `PENDING_RESERVATION_TTL_MINUTES` (30 min ;
  `reservationExpiry.ts`, échéance déduite de `created_at`, exposée en `expires_at`). Le
  paiement Stripe ouvert est annulé **avant** la réservation ; un paiement abouti ou en cours
  n'est jamais expiré.

## Sécurité — invariants à préserver

- Le rôle ne provient jamais de données contrôlées par le client.
- Les profils ne sont pas lisibles publiquement (soi-même ou admin).
- Montants et commissions calculés serveur, jamais confiance au client.
- Mots de passe bcrypt + **politique** (≥ 8 car., minuscule/majuscule/chiffre — schéma
  zod partagé `server/src/auth/passwordPolicy.ts` ↔ `src/lib/password.ts`).
- **Verrouillage de compte** après N échecs de connexion (`users.locked_until`). **Lot B** : les
  vérifications demandées à un utilisateur déjà connecté (mot de passe actuel pour changer de mot
  de passe, activer/désactiver la 2FA, supprimer le compte ; code 2FA à la désactivation) passent
  par `assertCurrentPassword` / `assertFactor` (`server/src/auth/lockout.ts`) : même compteur,
  même 423. Un succès ne remet pas le compteur à zéro (seule une connexion complète le fait).
  **Lot AH** : toute vérification réserve sa tentative en base **avant** de vérifier
  (`reserveLoginAttempt`, incrément conditionnel) — jamais une garde lue au début de la requête ;
  succès sans session ou réauthentification réussie ⇒ `releaseLoginAttempt`.
- **Refresh tokens persistés et à rotation** (`refresh_tokens` ; usage unique,
  réutilisation d'un jeton **déjà tourné** ⇒ révocation de la famille ; un jeton révoqué
  par déconnexion ou changement de mot de passe est seulement refusé). Voir
  `server/src/auth/refreshTokens.ts`.
  Changement de mot de passe et déconnexion révoquent les sessions. **Lot S** : la rotation est
  conditionnelle (`revoked_at IS NULL`, transaction) — deux rafraîchissements simultanés ⇒ un seul
  passe, l'autre révoque la famille ; le front n'en lance qu'un à la fois (`refreshTokens`,
  `src/lib/api.ts` : déduplication + verrou Web Locks `bsc-auth-refresh` entre onglets).
  **Lot W** : une prise perdue ne révoque la famille que si le jeton a **tourné** (`replacedById`) —
  une déconnexion simultanée n'est qu'un refus ; la déconnexion révoque aussi les successeurs du
  jeton présenté (rafraîchissement parti juste avant).
- **Mot de passe oublié** : jeton de reset à usage unique haché (`password_reset_tokens`),
  réponse anti-énumération (`/auth/forgot-password` renvoie toujours 200). Voir
  `server/src/auth/passwordReset.ts`. Le reset révoque toutes les sessions. **Lot AD** : le lien est pris par
  `claimPasswordResetToken` (passage conditionnel) dans la transaction du nouveau mot de passe — deux envois
  simultanés n'en font passer qu'un ; un changement de mot de passe périme les liens ouverts.
- **Email et nom (Lot N)** : un email est comparé en minuscules sans espaces (`emailSchema`,
  `routes/auth.ts` ; migration qui normalise les comptes existants, connexion qui retrouve un
  ancien compte écrit avec une autre casse) ; le nom affiché fait au plus `FULL_NAME_MAX` (100)
  caractères des deux côtés (`auth/profileFields.ts` ↔ `src/lib/profileFields.ts`).
- **Jetons d'accès et mot de passe (Lot N)** : un changement ou une réinitialisation du mot de
  passe invalide aussi les jetons d'accès émis avant (`iat` < `users.password_changed_at` ⇒ 401,
  `authenticate`). `revokeAllForUser` ferme aussi les flux SSE ouverts au nom du compte
  (`closeUserStreams`, `events.ts`) ; le flux des approbations relit le compte à chaque battement
  et se ferme s'il est suspendu ou change de rôle.
- **Vérification d'email** : jeton à usage unique haché (`email_verification_tokens`),
  envoyé à l'inscription ; `users.email_verified_at` + `email_verified` exposé. Voir
  `server/src/auth/emailVerification.ts`. Vérification souple (ne bloque pas l'usage), **sauf**
  (Lot S) l'activation de la 2FA (403) et le nom d'une organisation qui invite (masqué). Un
  `reset-password` vérifie l'adresse et retire une 2FA posée avant cette preuve, ainsi que le
  compte de versement Stripe (Lot W : `stripe_account_id`, `payouts_enabled`). **Lot X** : le lien
  `POST /auth/verify-email` exige la session du compte visé (`authenticate` ; jeton d'un autre
  compte ⇒ 400, non consommé) — sinon la titulaire d'une adresse vérifiait d'un clic le compte
  qu'un autre avait ouvert à son nom. `/verify-email` passe par la connexion (`state.from`).
- **Énumération (Lot S)** : une adresse inconnue se verrouille au même seuil qu'un compte
  (`unknownEmailLocked`, `lockout.ts` ; Lot W : sans fenêtre de temps, marque `auth.account_locked`
  posée par `countUnknownEmailFailure`) et se vérifie au même coût (`verifyPasswordOrDummy`) ;
  `forgot-password` n'attend pas l'email. Le `409` de `signup` sur une adresse prise est un
  risque **assumé** (`docs/THREAT_MODEL.md`).
- **Double authentification (TOTP)** opt-in (`users.totp_enabled/totp_secret`,
  `mfa_recovery_codes` hachés). Voir `server/src/auth/totp.ts` (RFC 6238 maison) et
  `mfa.ts`. `login` exige un `code` quand activée. Ne jamais logguer le secret TOTP.
  Durcie (P1-16) : un code faux compte dans le verrouillage ; un pas TOTP ne sert qu'une
  fois (`users.last_totp_step`, toujours passer par `consumeTotp` / `verifyMfaCode`) ; un code
  de secours est pris atomiquement (Lot B : deux connexions simultanées n'en font passer qu'une) ;
  activer ou désactiver exige le mot de passe et déconnecte les autres appareils.
- **SMS** (Décision 4) : login SMS différé ; le SMS ne servira qu'à la vérification du numéro ou
  aux notifications, **jamais comme facteur unique** ; email + TOTP restent la référence. Aucun
  code, dépendance, route ni champ SMS ; aucun texte ne promet un code par SMS
  (`src/lib/noSmsLogin.test.ts`). Le canal `sms` du constat de non-présentation n'est qu'une
  déclaration de l'hôte. Voir `docs/business/DECISIONS_JURIDIQUES.md` §9.
- JWT courts + refresh. Aucun secret committé (`.env` ignoré, `.env.example` fourni).
- **Refresh token = cookie `httpOnly`** (`bsc_refresh`, `Path=/api/auth`), **jamais dans le
  corps JSON** (ni `localStorage`/JS) — anti-vol de session par XSS. Les réponses
  `signup`/`login`/`refresh`/`change-password` ne contiennent que l'access token, l'utilisateur
  et le profil. Le front ne garde que l'access token et envoie `credentials: 'include'`.
  Ne remets pas le refresh en `localStorage` **ni dans une réponse**. CSP stricte
  dans `index.html` (script-src 'self' + Stripe ; `connect-src` = origine de `VITE_API_URL`
  injectée par `vite.config.ts`, `localhost:4000` en dev seulement — Lot B). `/metrics` est fermé
  (404) en production sans `METRICS_TOKEN` (`metrics.ts`), jeton en en-tête seulement (Lot AA). En prod, secrets JWT forts imposés
  (`assertProductionSecrets`) et paiement Stripe obligatoire (`assertProductionPayments`).
- **Journal d'audit** : toute nouvelle action sensible (admin **ou** owner) doit appeler
  `recordAudit` (`server/src/audit.ts`) — table append-only `audit_logs`, best-effort (ne
  casse jamais l'action). Actions owner déjà tracées : create/update/delete conciergerie,
  changement de capacité, create/delete blocage.
- **Suppression d'une fiche** (Lot A) : `DELETE /concierges/:id` refuse (409) sous réservation
  à venir ou en cours, pass en cours ou litige ouvert ; avec un historique, la fiche est
  **fermée** (`closeSite`, `gdpr.ts` : même anonymisation qu'à l'effacement d'un hôte, 410
  ensuite), jamais supprimée — réservations, commissions, pénalités et avis y renvoient. La base
  l'impose : `reservations.concierge_id` est en `ON DELETE RESTRICT`.
- **Modération des fiches** : une fiche approuvée dont l'hôte change le contenu validé
  (`REVALIDATED_FIELDS` dans `routes/concierges.ts` : nom, description, adresse, coordonnées,
  photos, tarifs) repasse `pending`, hors ligne jusqu'à réapprobation. Tout nouveau champ
  visible du public et vérifié par la modération doit rejoindre cette liste. **Lot X** : les
  équipements n'en font pas partie mais viennent d'une **liste fermée** (`SITE_AMENITIES`,
  `server/src/amenityOptions.ts` ↔ `AMENITY_OPTIONS`, `src/lib/amenities.ts`, comparées par
  `amenities.test.ts` — modifier les deux) ; une valeur déjà sur la fiche reste ; l'admin hors liste.
  Un nouveau texte public est soit modéré, soit pris dans une liste.
- **Photos d'une fiche** (Lot B) : uniquement des images envoyées par `/uploads/images`
  (`imageKey`, `storage.ts`), 8 au plus. **Lot N** : chaque envoi est inscrit dans
  `uploaded_images` (quota `UPLOAD_DAILY_MAX` par compte et par 24 h, 429) ; une image qu'aucune
  fiche ne référence 24 h après l'envoi est supprimée (`purgeOrphanUploads`, tâche de
  conservation) ; une URL externe ou un chemin fabriqué ⇒ 400
  (`assertOwnImages`, `routes/concierges.ts`). À la modification, une photo déjà présente sur la
  fiche reste acceptée telle quelle. **Lot S** : une photo ajoutée doit avoir été envoyée par le
  compte (`uploaded_images.uploader_id`) ou figurer déjà sur une de ses fiches (400 sinon) ; l'admin
  modère sans cette limite.
- **Effacement RGPD et sessions** (Lot B) : `anonymizeUser` supprime les `refresh_tokens` (IP de
  création comprise) et les invitations adressées à l'email de la personne.

## Pièges

- Après modif de `schema.prisma` : créer une migration `npm run prisma:migrate`
  (`prisma migrate dev`, régénère aussi le client). Ne pas utiliser `db push` (le
  schéma est versionné via `server/prisma/migrations/`).
- Le temps réel Supabase n'existe plus : la disponibilité passe désormais par le bus SSE
  (`events.ts`) — `EventEmitter` en mémoire, adossé à Redis pub/sub (`REDIS_URL`) pour un
  déploiement multi-instances. **Lot V** : Redis ne doit jamais bloquer l'API — tout nouveau
  client prend `failFastRedisOptions()` (sauf l'abonné pub/sub, qui se reconnecte sans fin), toute
  promesse Redis créée hors requête a son `.catch` (un rejet non suivi arrête le serveur), les
  limiteurs restent en `passOnStoreError`, et `/api/health` / `/api/ready` restent montées avant le
  limiteur. Le limiteur d'authentification ne compte que `AUTH_LIMITED_PATHS` (essais de secret) :
  une nouvelle route d'auth qui éprouve un secret s'y ajoute ; les flux SSE publics sont plafonnés
  par IP (`SSE_MAX_CONNECTIONS_PER_IP`), celui des approbations par compte. Les approbations admin **sont** branchées au SSE
  (`/concierges/approvals/stream`, ticket éphémère). Ce ticket est à **usage unique** : la
  reconnexion native d'`EventSource` le réutiliserait (401). `useApprovalStream` ferme donc
  le flux sur erreur et le rouvre avec un nouveau ticket (délai croissant), puis appelle
  `onChange(null)` pour que la page recharge ce qu'elle a manqué.
- Ne réintroduis **jamais** `refreshToken` dans une réponse JSON : le cookie `httpOnly` est
  la seule voie (tests : `auth.test.ts`, `auth-cookie.test.ts`).
- Toute écriture d'argent (commission, remboursement, versement) doit passer par
  `recordLedger` **dans la même transaction** que la mutation. Un `status = 'paid'` sans
  écriture au grand-livre est un trou comptable.
- **La base impose l'ajout seul et les statuts** (migration `20261205030000_db_invariants`) :
  `ledger_entries` refuse UPDATE/DELETE/TRUNCATE (corriger = contre-passer) ; `audit_logs` aussi,
  sauf l'effacement RGPD (IP à NULL, clés de metadata retirées). Les statuts principaux ont une
  contrainte `CHECK` : **un nouveau statut ou compte du grand-livre exige une migration** qui
  élargit la contrainte (sinon l'écriture échoue en base). Test : `db-invariants.test.ts`.
- Utiliser npm uniquement (`bun.lock` supprimé au Lot E) ; Node 24 (`.nvmrc`, `engines`). La CI
  refuse toute faille haute ou critique des dépendances de production (`npm audit --omit=dev`).
- zod est en **v4** des deux côtés (Lot E) : `error.issues` (plus `.errors`), paramètre `error`
  (plus `errorMap` / `required_error` / `invalid_type_error`).

## Docs

- `docs/PLAN_CORRECTION.md` — état des correctifs (lot 1 livré) et invariants à préserver.
- `docs/POINT_FONCTIONNEL.md` — point fonctionnel de référence (état par domaine, écarts doc/code).
- `docs/PLANNING.md` — feuille de route et priorités.
- `docs/DOCUMENTATION_TECHNIQUE.md` — architecture, schéma, référence API.
- `docs/DOCUMENTATION_FONCTIONNELLE.md` — rôles, parcours, règles métier.
