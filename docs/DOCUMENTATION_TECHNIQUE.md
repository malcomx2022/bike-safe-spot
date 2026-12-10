# Documentation technique — BikeConciergerie

Version : 1.2 · Dernière mise à jour : 2026-12-07 (lot P)

## 1. Vue d'ensemble

BikeConciergerie est une application web (SPA + API REST) de conciergerie /
stationnement sécurisé de vélos. Elle a été migrée d'une architecture Supabase
(BaaS) vers une stack **PostgreSQL auto-hébergée** avec un backend applicatif dédié.

```
┌───────────────────────┐     HTTP/JSON + JWT      ┌────────────────────────────┐
│  Frontend (SPA)       │ ───────────────────────► │  API REST (Express)        │
│  React + Vite + TS    │ ◄─────────────────────── │  server/                   │
│  shadcn/ui + Tailwind │                          └──────────────┬─────────────┘
│  src/lib/api.ts       │                                         │ Prisma
└───────────────────────┘                              ┌──────────▼───────────┐
                                                        │   PostgreSQL 16      │
                                                        └──────────────────────┘
```

## 2. Stack technique

| Couche | Technologies |
|--------|--------------|
| Frontend | React 18, Vite 7, TypeScript 5, React Router 7, @tanstack/react-query, shadcn/ui (Radix), Tailwind CSS, zod, Mapbox GL, PWA (vite-plugin-pwa / Workbox) |
| Backend | Node.js, Express 4, Prisma 5, zod |
| Auth | JWT (jsonwebtoken), bcryptjs |
| Base de données | PostgreSQL 16 |
| Outillage | tsx, ESLint, Docker Compose, Vitest 4 (unit front + back), Playwright (e2e) |

## 3. Organisation du dépôt

```
/                       Frontend (racine)
  src/lib/api.ts        Client API typé (unique passerelle réseau)
  src/hooks/            useAuth + hooks de données
  src/pages/            Pages (routes dans src/App.tsx)
  src/components/        Composants (ui/ = shadcn, seulement ceux importés — garde `unusedUi.test.ts`)
server/                 Backend
  prisma/schema.prisma  Source de vérité du schéma
  prisma/seed.ts        Données initiales (admin, commission, formules de pass ; organisation démo hors prod)
  src/index.ts          App Express
  src/routes/           Routes par domaine
  src/middleware/        authenticate, authorize, validate, error
  src/auth/             password (bcrypt), tokens (JWT), roles
  src/serializers.ts    camelCase Prisma -> snake_case API
docs/                   Cette documentation
supabase/migrations/    Historique (superseded par Prisma)
```

## 4. Modèle de données

Défini dans `server/prisma/schema.prisma`. Toutes les clés primaires sont des UUID.

### Tables

**users** — identité d'authentification (remplace `auth.users` de Supabase)
`id, email (unique), password_hash, failed_login_attempts, locked_until,
password_changed_at, email_verified_at, totp_secret, totp_enabled, created_at, updated_at`

**mfa_recovery_codes** — codes de secours 2FA à usage unique (hachés)
`id, user_id, code_hash (SHA-256), used_at, created_at`

**refresh_tokens** — refresh tokens persistés (rotation + révocation)
`id (= jti du JWT), user_id, token_hash (SHA-256, unique), expires_at, revoked_at,
replaced_by, created_by_ip, created_at`

**password_reset_tokens** — jetons de réinitialisation à usage unique (mot de passe oublié)
`id, user_id, token_hash (SHA-256, unique), expires_at, used_at, created_at`

**email_verification_tokens** — jetons de vérification d'email à usage unique
`id, user_id, token_hash (SHA-256, unique), expires_at, used_at, created_at`

**notification_preferences** — opt-out par utilisateur pour les notifications non critiques,
**par canal** (email/push, contrôlés indépendamment)
`id, user_id, type (reservation_reminder|new_reservation|payment_receipt),
channel (email|push, déf. email), enabled (déf. true), created_at, updated_at`,
`unique(user_id, type, channel)` — ligne absente = activé

**push_subscriptions** — abonnements Web Push (VAPID), un par navigateur/appareil
`id, user_id, endpoint (unique), p256dh, auth, created_at` — pruné automatiquement
quand le service de push signale l'endpoint disparu (404/410)

**profiles** — profil public/perso, clé = `users.id`
`id, email, full_name, phone, stripe_account_id (compte Connect owner),
payouts_enabled (cache Connect, MAJ par webhook), created_at, updated_at`

**user_roles** — rôles (relation N-1 vers users), `unique(user_id, role)`
`id, user_id, role (enum: cyclist|owner|admin), created_at`

**concierge_services** — conciergeries
`id, owner_id, name, description, address, city, postal_code, latitude, longitude,
hourly_rate, daily_rate, weekly_rate?, monthly_rate?, cancellation_cutoff_hours (déf. 24),
cancellation_fee_rate (déf. 0), capacity, available_capacity, amenities[], images[],
is_active, approval_status (pending|approved|rejected), approved_at, approved_by,
rejection_reason, created_at, updated_at`

**reservations** — réservations
`id, cyclist_id, concierge_id, start_date, end_date, total_amount, status
(pending|confirmed|in_progress|completed|cancelled), payment_status
(pending|paid|refunded), payment_intent_id, special_requests, reminder_sent_at
(rappel envoyé), created_at, updated_at`

**validation_codes** — codes check-in (1-1 avec reservation)
`id, reservation_id (unique), qr_code (unique), pin_code, is_validated, validated_at,
validated_by, created_at, updated_at`

**commissions** — grand-livre des commissions (1-1 avec reservation)
`id, reservation_id (unique), owner_id, commission_amount, platform_amount,
owner_payout_amount, commission_rate, fixed_fee, status (pending|on_hold|paid|refunded),
paid_at, payout_id (FK -> payouts, nullable), created_at, updated_at`

**payouts** — lots de reversement regroupant les commissions dues d'un owner
`id, reference (unique), owner_id, amount, commission_count,
status (pending|processing|paid|failed|cancelled), period_start, period_end,
attempts, failure_reason, stripe_transfer_id, processed_at, created_at, updated_at`
(`stripe_transfer_id` = transfert Connect réel, pour qu'un retry ne repaie pas.)

**disputes** — litiges (réservation contestée par le cycliste)
`id, reservation_id, cyclist_id, reason, status (open|resolved|rejected),
resolution, refund_amount, resolved_by, resolved_at, created_at, updated_at`

**ledger_entries** — grand-livre append-only, imposé par trigger SQL (une ligne par compte impacté et par événement)
`id, occurred_at, entry_type (payment|payout|refund|cancellation),
account (gmv|platform_commission|owner_payable|owner_paid|refund|cancellation_fee),
amount (signé), owner_id?, reservation_id?, payout_id?, reference, description, created_at`

**commission_settings** — versions du barème de commission (une seule `is_active`)
`id, commission_rate (0..1), fixed_fee, description, is_active, effective_from, cancelled_at, created_at, updated_at`
— lot AL : la version en vigueur est la plus récente non annulée dont `effective_from` est passé
(`inForceCommission`, `hostTerms.ts`) ; une hausse attend 15 jours (`promoteDueHostTerms`, tâche des rappels).

**insurance_certificates** — lot AL (D1) : attestations d'assurance des hôtes
`id, owner_id, insurer, policy_number, valid_until, file_key (privé), status (pending|accepted|rejected),
reviewed_by_id?, reviewed_at?, rejection_reason?, expiry_soon_notice_at?, expired_notice_at?, created_at, updated_at`
— avertissements à J-30 et à l'échéance (`sendInsuranceExpiryNotices`) ; effacées avec le compte.

**content_reports** — lot AL (DSA art. 16) : signalements de fiches et d'avis
`id, target_type (concierge|review), target_id, category, description, reporter_id?, reporter_email?,
status (open|actioned|dismissed), decision?, decided_by_id?, decided_at?, created_at` — description et
adresse vidées un an après la décision (`purgeDecidedReports`).

**profiles** (lot AL) : `host_status (professional|individual)`, `legal_name`, `siret`, `vat_number`,
`birth_date`, `tax_address`, `tax_id`, `host_info_updated_at` — servis à l'hôte et à l'admin ; le public ne
voit que `host_status` sur une fiche. Archivés (`erased_account_archives.tax_data`) à l'effacement.

**platform_settings** — réglages plateforme clé/valeur (flags, tarifs proposés)
`key (PK), value (JSON), updated_at` — clé absente = défaut de `src/platformSettings.ts`
(`passes_enabled`, `hourly_enabled`, `suggested_monthly_rate`, `suggested_daily_rate`,
`employer_per_employee_price`, `employer_min_employees`, barème de pénalité de l'hôte, et — lot AK,
décision D7 — `mediator_name`, `mediator_url` (https seulement), `mediator_address` : le médiateur de
la consommation, affiché en pied de page et sur la page Litiges du cycliste, rappelé dans l'email de
décision d'un litige (résolu ou rejeté) ; vide = rien d'affiché, et la liste « prêt pour la mise en
ligne » le signale (élément `mediator`, requis)) ;
historique dans `audit_logs` (`settings.update`). **Public** via `GET /api/config` : aucun secret.

**employer_leads** — prospects employeurs de la landing `/employeurs` (données personnelles de prospection)
`id, company, siret?, contact_name, email, phone?, employees, sites?, message?, status
(new|contacted|qualified|lost), source (déf. landing), created_at, updated_at` — réservés à l'admin ;
**purgés après 3 ans sans contact** (`updated_at`), à chaque dépôt et à chaque consultation admin.

**host_leads** — prospects hôtes de la page `/devenir-hote` (funnel d'acquisition des hôtes) : `id, business_name, business_type (hotel|shop|cafe|bike_shop|parking|building|other), contact_name, email, phone?, address?, spots, message?, status (new|contacted|meeting|signed_up|lost), source, created_at, updated_at`. Mêmes règles que `employer_leads` (jamais publique, purge après 3 ans sans contact) ; statut, type et `spots > 0` imposés par des contraintes `CHECK`.

**Socle B2B (lot B, B1)** — tables posées, routes en B2–B4. Un *site* reste une conciergerie.
- **organizations** — `id, name, type (operator|employer), siret?, vat_number?, billing_email?,
  status (pending|active|suspended, déf. pending), created_at, updated_at`.
- **organization_members** — `id, org_id → organizations (cascade), user_id → users (cascade),
  role (owner|manager|staff|billing), created_at` ; unique `(org_id, user_id)`. Le rôle
  d'organisation est lu en base à chaque requête, jamais porté par le token.
- **pass_plans** — `id, code (unique : monthly|day|yearly), name, duration_days, price?, is_active` ;
  `price` nul = prix dérivé du site (D1 : mensuel = `monthly_rate`, journée = `daily_rate`,
  annuel = 10 × `monthly_rate`). Créées par le seed (`ensurePassPlans`, sans écraser un prix).
- **passes** — `id, user_id → users (restrict), plan_id → pass_plans (restrict), concierge_id?
  (set null), employer_org_id? (set null), status (pending|active|past_due|cancelled|expired),
  starts_at?, ends_at?, auto_renew (déf. false), stripe_subscription_id? (unique)`.
- **contracts** — `id, employer_org_id (restrict), concierge_id (restrict), seats, per_employee,
  subsidy_rate, starts_at, ends_at?, status (draft|active|ended, déf. draft)`.
- **invoices** — `id, org_id (restrict), number? (unique), period_start, period_end, amount_ht,
  vat_rate (déf. 0,20), vat_amount, status (draft|open|paid|void), stripe_invoice_id? (unique),
  issued_at?, paid_at?`.
- Colonnes facultatives ajoutées : `concierge_services.org_id` (set null), `reservations.pass_id`
  (set null ; D5 : réservation-période d'un pass), `reservations.stripe_invoice_id` (unique,
  B3 : facture Stripe de la période), `profiles.stripe_customer_id` (unique).
- RGPD : l'export inclut appartenances et pass ; l'effacement supprime les appartenances,
  efface `stripe_customer_id` et est refusé (409) tant qu'un pass est `active`/`past_due`.
  Lot AH : le client Stripe lui-même est supprimé (`eraseStripeCustomer`) ; une panne est
  tracée `gdpr.stripe_customer_erase_failed` (id du client) et signalée aux admins.

**capacity_audit_log** — audit des changements de capacité
`id, concierge_id, changed_by, old_capacity, new_capacity, reason, created_at`

**audit_logs** — journal append-only (trigger SQL ; seule exception : effacement RGPD de l’IP et de clés de metadata) des actions sensibles (admin, owner **et** auth)
`id, actor_id (SetNull), action, target_type (concierge|user|dispute|payout|block|auth),
target_id, metadata (JSON), ip, created_at` — actions admin :
`concierge.approve|reject`, `user.role_change`, `dispute.resolve|reject`,
`payout.run|process|retry|cancel` ; actions owner : `concierge.create|update|delete`,
`concierge.capacity_change`, `block.create|delete` ; **événements d'authentification**
(`target_type=auth`) : `auth.signup`, `auth.login`, `auth.login_failed`
(metadata `reason`: bad_password|unknown_email|locked|mfa_invalid), `auth.account_locked`,
`auth.logout`, `auth.password_change`, `auth.password_reset_requested|completed`,
`auth.mfa_enabled|disabled`

**capacity_blocks** — blocages datés (maintenance/fermeture) réservant des places
`id, concierge_id, start_date, end_date, spots, reason, created_by, created_at`

**reviews** — avis (1-1 avec reservation)
`id, reservation_id (unique), concierge_id, cyclist_id, rating (1..5), comment,
created_at, updated_at`

### Relations principales
- `users 1—1 profiles`, `users 1—N user_roles`
- `users(owner) 1—N concierge_services`
- `users(cyclist) 1—N reservations`, `concierge_services 1—N reservations`
- `reservations 1—1 validation_codes | commissions | reviews`
- `users(owner) 1—N payouts`, `payouts 1—N commissions` (une commission appartient à ≤ 1 lot)
- `reservations 1—N disputes`, `users(cyclist) 1—N disputes`

## 5. Authentification (JWT)

Flux (voir `server/src/routes/auth.ts`, `src/auth/tokens.ts`, `src/lib/api.ts`) :

1. `POST /api/auth/signup` ou `/login` → renvoie `{ accessToken, user, profile }` **et pose
   le refresh token dans un cookie `httpOnly`** (`bsc_refresh`, `SameSite`, `Secure` en prod,
   `Path=/api/auth`). Le refresh **n'est jamais exposé au JavaScript** (mitige le vol de
   session par XSS) : il n'apparaît **dans aucun corps JSON** — ni à l'inscription, ni au
   login, ni au refresh, ni au changement de mot de passe (`buildAuthSession` +
   `setRefreshCookie` dans `routes/auth.ts`).
2. Le front ne conserve **que l'access token** (`bsc_access_token` en `localStorage`) ; les
   requêtes partent avec `credentials: 'include'` pour que le cookie accompagne `/auth/refresh`.
3. Chaque requête authentifiée envoie `Authorization: Bearer <accessToken>`.
4. Sur `401`, le client tente **une fois** `POST /api/auth/refresh` (**cookie**, sans corps),
   puis rejoue la requête. Échec → purge de l'access token.
5. `GET /api/auth/me` restaure la session au chargement de l'app.

> Côté serveur, `readRefreshToken` accepte le cookie **ou** le corps (repli pour les clients
> non-navigateur/tests) ; `/refresh` **fait tourner** le cookie, `/logout` le **révoque et l'efface**.

- Access token court (`JWT_ACCESS_TTL`, défaut 15 min), refresh long (`JWT_REFRESH_TTL`, 30 j).
- Mots de passe : bcrypt (10 rounds).
- Le token porte `{ sub, email, role }`.

### 5.1 Durcissement (voir `src/auth/passwordPolicy.ts`, `src/auth/refreshTokens.ts`)

- **Politique de mot de passe** — appliquée à l'inscription et au changement : ≥ 8
  caractères, au moins une minuscule, une majuscule et un chiffre (schéma zod partagé
  front/back, `src/lib/password.ts` côté front).
- **Verrouillage de compte** — après `AUTH_MAX_FAILED_ATTEMPTS` (déf. 5) connexions
  échouées consécutives, le compte est verrouillé pour `AUTH_LOCK_DURATION_MS`
  (déf. 15 min) ; les tentatives sont alors refusées avec `423` (même mot de passe
  correct). Une connexion réussie remet le compteur à zéro. Complète le rate-limit par
  IP (`authLimiter`). Champs `users.failed_login_attempts` / `locked_until`. **Lot AH** :
  chaque essai réserve sa tentative en base **avant** la vérification
  (`reserveLoginAttempt`, incrément conditionnel : non verrouillé, sous le seuil) — des
  essais simultanés ne dépassent pas le seuil ; un bon mot de passe qui n'ouvre pas de
  session (code 2FA attendu, compte suspendu) ou une vérification réussie d'un compte
  connecté rend sa place (`releaseLoginAttempt`) ; un compteur resté au seuil sans verrou
  devient un verrou ordinaire.
- **Rotation des refresh tokens** — les refresh tokens sont persistés (table
  `refresh_tokens`, seul un SHA-256 du token est stocké ; le `jti` du JWT est l'id de
  la ligne). Chaque `/auth/refresh` **révoque** le token présenté et en émet un nouveau
  (usage unique). Présenter un token déjà révoqué est traité comme une **réutilisation /
  vol** et révoque **toute la famille** de tokens de l'utilisateur.
- **Changement de mot de passe** (`/auth/change-password`) — re-vérifie le mot de passe
  actuel, applique la politique, **révoque toutes les sessions** (refresh tokens) puis
  renvoie une session fraîche à l'appelant.
- **Déconnexion** (`/auth/logout`) — révoque le refresh token présenté (best-effort ;
  appelé par `signOut` côté front). **Lot W** : ses successeurs aussi (rafraîchissement parti
  juste avant) ; `push_endpoint` (facultatif) retire l'abonnement push de l'appareil, que le
  front désinscrit ensuite du navigateur. Une déconnexion concurrente à un rafraîchissement ne
  révoque pas les autres appareils (seule une vraie réutilisation d'un jeton tourné le fait).
- **Abonnements push et sessions (lot W)** : `revokeAllForUser` (changement ou réinitialisation
  du mot de passe, suspension, réutilisation d'un jeton) supprime aussi les abonnements push du
  compte ; seul un changement de 2FA les garde. Après un changement de mot de passe, l'appareil
  courant réinscrit le sien (`resyncPushSubscription`).
- **Mot de passe oublié** (`/auth/forgot-password` → email → `/auth/reset-password`,
  voir `src/auth/passwordReset.ts`) — `forgot-password` renvoie **toujours 200** (pas
  d'énumération de comptes ; l'email part sans être attendu — lot S) et, si l'email existe, envoie un lien à usage unique
  `APP_URL/reset-password?token=…` (jeton aléatoire, seul son SHA-256 est stocké dans
  `password_reset_tokens`, TTL `PASSWORD_RESET_TTL_MS`, déf. 1 h). `reset-password`
  valide le jeton (non utilisé, non expiré), applique la politique, met à jour le mot
  de passe, **marque le jeton et les autres jetons de reset comme utilisés**, réinitialise
  le verrouillage et **révoque toutes les sessions**. Lot S : le lien prouve la maîtrise de
  l'adresse — un compte non vérifié le devient, et une 2FA posée avant cette preuve est retirée
  (secret et codes de secours). Lot W : le compte de versement Stripe branché avant cette preuve
  aussi (`stripe_account_id` vidé, `payouts_enabled` faux ; audit `payout_account_reset`).
- **Énumération (lot S)** : une adresse inconnue est verrouillée au même seuil qu'un compte
  (`unknownEmailLocked`, lu au journal d'audit ; lot W : sans fenêtre de temps, comme le compteur
  d'un compte — le seuil pose une marque `auth.account_locked` sans auteur, `countUnknownEmailFailure`) et la connexion fait un bcrypt factice
  (`verifyPasswordOrDummy`). Seule l'inscription répond `409` sur une adresse prise : risque
  assumé (`THREAT_MODEL.md`).
- **Double authentification (TOTP)** (voir `src/auth/totp.ts`, `src/auth/mfa.ts`) —
  opt-in par utilisateur. `POST /auth/mfa/setup` génère un secret (base32) et l'URI
  `otpauth://` (QR) ; `POST /auth/mfa/enable` valide un premier code, active
  `users.totp_enabled` et renvoie des **codes de secours** à usage unique (hachés dans
  `mfa_recovery_codes`) ; `POST /auth/mfa/disable` désactive après un code valide.
  Les deux exigent aussi le **mot de passe** du compte et **déconnectent les autres
  appareils** (l'appareil courant reçoit un nouveau cookie de refresh). Un code TOTP ne
  sert qu'une fois (`users.last_totp_step` : un pas déjà utilisé, ou plus ancien, est
  refusé) et un code faux à la connexion compte dans le verrouillage du compte (P1-16).
  Quand la 2FA est active, `login` exige un `code` (TOTP ou code de secours) et répond
  `401 { mfa_required: true }` sinon. TOTP implémenté maison (RFC 6238, HMAC-SHA1, fenêtre
  ±1 pas de 30 s), sans dépendance externe.
- **Vérification d'email** (voir `src/auth/emailVerification.ts`) — à l'inscription, un
  lien à usage unique `APP_URL/verify-email?token=…` est envoyé (jeton haché SHA-256 dans
  `email_verification_tokens`, TTL `EMAIL_VERIFICATION_TTL_MS`, déf. 24 h). `POST
  /auth/verify-email` valide le jeton et renseigne `users.email_verified_at` — **Lot X** :
  seulement pour la personne connectée au compte visé (`authenticate` ; jeton d'un autre compte
  ⇒ 400, non consommé), sinon la titulaire d'une adresse vérifiait en un clic le compte ouvert
  par un autre à son nom ; la page `/verify-email` passe par la connexion ; `POST
  /auth/resend-verification` (authentifié) renvoie un lien tant que l'email n'est pas
  confirmé. La vérification est **souple** : le compte est utilisable sans bloquer, et
  `email_verified` est exposé dans la réponse d'auth et `/auth/me` (bannière UI + renvoi).

## 6. Autorisation (remplace la RLS)

Les anciennes policies RLS sont traduites en middlewares Express :

- `authenticate` (`src/middleware/authenticate.ts`) — vérifie le JWT, remplit `req.user`.
- `requireRole(...roles)` (`src/middleware/authorize.ts`) — restreint par rôle.
- Contrôles fins de propriété (ex. « owner de la conciergerie » ou « cycliste
  propriétaire de la réservation ») effectués dans les handlers.

Rôle principal : un compte peut avoir plusieurs rôles ; on dérive un rôle principal
par précédence `admin > owner > cyclist` (`src/auth/roles.ts`).

## 7. Référence API

Base : `/api`. Réponses en JSON `snake_case`. Erreurs : `{ "error": "message" }`
avec un statut HTTP (`400` validation, `401` non authentifié, `403` interdit,
`404` introuvable, `409` conflit).

### Auth
| Méthode | Route | Auth | Description |
|---------|-------|------|-------------|
| GET | `/concierges/:id/calendar-url` | owner(sien)/admin | URL d'abonnement iCal (jeton HMAC dérivé de `JWT_ACCESS_SECRET`) |
| POST | `/concierges/:id/calendar-url/regenerate` | owner(sien)/admin | Renouvelle le secret du flux iCal : toutes les URL déjà partagées cessent de fonctionner ; renvoie la nouvelle URL ; audit `concierge.calendar_secret.rotate` |
| GET | `/concierges/:id/calendar.ics?token=` | jeton | Flux iCalendar des créneaux réservés et bloqués. Public par nécessité (les agendas ne posent pas d'en-tête) : **aucune donnée personnelle** n'y figure |
| GET/PUT | `/profiles/me/host-info` | owner/admin | Lot AL (D3, DAC7) : statut d'hôte `professional` (raison sociale, SIRET valide, TVA facultative, adresse) ou `individual` (date de naissance — majeur —, adresse fiscale, NIF ; nom complet exigé) ; `complete` dit s'il est complet ; tracé `host_info.update` |
| GET/POST | `/profiles/me/insurance` | owner/admin | Lot AL (D1) : attestations d'assurance de l'hôte (`current_id` = acceptée en cours de validité) ; dépôt multipart `file` (PDF, JPEG ou PNG, 5 Mo), `insurer`, `policy_number`, `valid_until` (future), `attestation=true` ; 3 en attente au plus (409) ; tracé `insurance.submit` |
| GET | `/profiles/me/export` | authentifié | Export RGPD (art. 15/20) : compte, profil, réservations, avis, litiges, conciergeries, commissions, reversements, sessions (sans jeton), journal d'audit de la personne, coordonnées de facturation de ses organisations (owner/billing) — lot S ; changements de capacité et blocages saisis (`capacity_changes`, `capacity_blocks`, motif compris) ; IP des tentatives de connexion échouées non restituée — lot W ; aucun secret. Le secret du flux iCal des conciergeries n'y figure pas |
| DELETE | `/profiles/me` | authentifié | Suppression RGPD (art. 17) : exige le mot de passe (faux ⇒ 400, jamais 401 — lot U), refuse (409) si une réservation est en cours, **anonymise** le compte (`deleted_at`) et révoque les sessions Refuse aussi (409) sous pass ou litige en cours ; efface les demandes particulières, le motif et la décision des litiges, et retire IP et email des lignes d'audit de la personne (P1-15). Hôte : ses fiches sont fermées et anonymisées (photos supprimées du stockage, `concierge_services.deleted_at`, 410 sur les routes publiques) ou transférées à un autre owner de leur organisation ; refus (409) si un cycliste a un pass en cours sur une fiche à fermer ; identité légale gardée dans `erased_account_archives` |
| PATCH | `/admin/users/:id/status` | admin | Suspend (`is_active: false`) ou réactive un compte ; la suspension révoque les sessions et bloque login/refresh/access token (403). `reason` optionnelle, tracée à l'audit |
| POST | `/auth/signup` | public | Inscription (`role` cyclist/owner ; admin exige `adminCode`) ; politique de mot de passe ; **`acceptTerms: true` obligatoire** — le serveur horodate le consentement (`users.terms_accepted_at`) et enregistre sa propre version des CGU (`users.terms_version`, constante `TERMS_VERSION`) |
| GET | `/auth/config` | public | `{ admin_signup_enabled }` : l'inscription administrateur est-elle ouverte (jamais le code lui-même) |
| POST | `/auth/login` | public | Connexion ; verrouillage après N échecs (`423`) ; `code` 2FA requis si activée (`401 { mfa_required }`) |
| POST | `/auth/refresh` | public | Rotation du refresh token (usage unique ; réutilisation ⇒ révocation) |
| POST | `/auth/logout` | public | Révoque le refresh token présenté et ses successeurs ; `push_endpoint` facultatif : retire l'abonnement push de l'appareil (lot W) |
| POST | `/auth/change-password` | token | Change le mot de passe ; révoque toutes les sessions |
| POST | `/auth/forgot-password` | public | Envoie un lien de réinitialisation (toujours `200`) |
| POST | `/auth/reset-password` | public | Réinitialise via un jeton ; révoque les sessions |
| POST | `/auth/verify-email` | connecté | Confirme l'email via un jeton — **Lot X** : du compte connecté seulement (sans session 401 ; jeton d'un autre compte 400, non consommé) |
| POST | `/auth/resend-verification` | token | Renvoie le lien de vérification |
| POST | `/auth/mfa/setup` | token | Démarre l'enrôlement 2FA (secret + otpauth) ; email vérifié exigé (403, lot S) |
| POST | `/auth/mfa/enable` | token | Active la 2FA (`code`, `password`) ; renvoie les codes de secours ; déconnecte les autres appareils |
| POST | `/auth/mfa/disable` | token | Désactive la 2FA (`code`, `password`) ; déconnecte les autres appareils |
| GET | `/auth/me` | token | Session courante (avec `email_verified`, `terms_version`, `terms_required_version`, `terms_current`) |
| POST | `/auth/accept-terms` | token | Accepte la version des CGU en vigueur (`version`) ; 409 si elle n'est plus en vigueur ; audit `terms.accept` |

### Profils
| Méthode | Route | Auth | Description |
|---------|-------|------|-------------|
| GET | `/profiles/:id` | self/admin | Profil |
| PATCH | `/profiles/me` | token | Mise à jour de son profil |
| GET | `/profiles/me/notifications` | token | Préférences **email** (effectives, par type) |
| PATCH | `/profiles/me/notifications` | token | Active/désactive un ou plusieurs types (canal email) |
| GET | `/profiles/me/push-notifications` | token | Préférences **push** (effectives, par type) |
| PATCH | `/profiles/me/push-notifications` | token | Active/désactive un ou plusieurs types (canal push) |

### Conciergeries
| Méthode | Route | Auth | Description |
|---------|-------|------|-------------|
| GET | `/concierges` | public | Liste (approuvées + actives), avec `average_rating` (1 décimale, `null` sans avis) et `review_count` — agrégats seuls, aucune donnée du cycliste |
| GET | `/concierges/mine` | owner/admin | Ses conciergeries |
| GET | `/concierges/admin` | admin | Toutes (`?status=pending`) ; Lot AI : une fiche fermée (`deleted_at`) sort des statuts de modération et de leurs `counts`, n'apparaît que sous `status=closed` (et sans statut) ; `counts.closed` |
| GET | `/concierges/:id` | public* | Détail (*owner/admin si non approuvée) |
| POST | `/concierges` | owner/admin | Création (statut `pending`). **Lot X** : `amenities` pris dans `SITE_AMENITIES` (`amenityOptions.ts`, 400 sinon ; 20 au plus, doublons retirés ; l'admin hors liste) |
| PATCH | `/concierges/:id` | owner(own)/admin | Modification. Sur une fiche approuvée, un hôte qui change le nom, la description, l'adresse, les coordonnées, les photos ou un tarif la remet `pending` (hors ligne jusqu'à réapprobation ; audit `concierge.revalidation_required` avec les champs). Équipements : liste fermée, une valeur déjà présente reste (Lot X) |
| DELETE | `/concierges/:id` | owner(own)/admin | Suppression (Lot A). Refusée (409) sous réservation à venir ou en cours, pass en cours ou litige ouvert. Avec un historique (réservations, pass, contrats), la fiche est **fermée** comme à l'effacement d'un hôte (`closeSite` : anonymisée, photos supprimées, `deleted_at`, 410 ensuite) — réservations, commissions, pénalités et avis restent ; sans historique, elle est supprimée. La base refuse la suppression d'un site qui a des réservations (`ON DELETE RESTRICT`) ; audit `concierge.delete` (`closed`) |
| POST | `/concierges/:id/approve` | admin | Approuve |
| POST | `/concierges/:id/sanction-notice` | admin | Ouvre la procédure « annulations répétées » (`reason`, ≥ 3 annulations sur 90 j, CGU acceptées) ; email d'observations sous 7 j ; audit `concierge.sanction_notice` |
| POST | `/concierges/:id/suspend` | admin | Après 7 j d'observations : suspend les nouvelles réservations 30 j (`reason`) ; renvoie `recidivism` ; audit `concierge.suspend` |
| POST | `/concierges/:id/unsuspend` | admin | Lève la suspension ou clôt la procédure (`reason`) ; audit `concierge.unsuspend` |
| POST | `/concierges/:id/reject` | admin | Rejette (`reason`) |
| POST | `/concierges/:id/resubmit` | owner(own)/admin | Remet une fiche **refusée** dans la file de modération (`pending`, motif de refus effacé) ; 409 si la fiche n'est pas refusée ; audit |
| PATCH | `/concierges/:id/capacity` | owner(own)/admin | MAJ capacité + audit |
| GET | `/concierges/availability` | public | Disponibilité de plusieurs sites sur un créneau (`?ids=a,b,…&start=&end=`, au plus 100 identifiants UUID) : `{ [id]: { capacity, available_capacity, booked, blocked, available } }`, un identifiant inconnu est absent ; 400 si liste vide, trop longue, identifiant ou créneau invalide |
| GET | `/concierges/:id/availability` | public | Disponibilité pour un créneau (`?start=&end=`) |
| GET | `/concierges/:id/availability/stream` | public | Flux **SSE** poussant les changements de dispo d'**une** conciergerie |
| GET | `/concierges/availability/stream` | public | Flux **SSE global** : chaque event `changed` porte `{ concierge_id }` (une seule connexion pour surveiller toute une liste) |
| POST | `/concierges/approvals/ticket` | authentifié | Échange l'access token (en-tête `Authorization`) contre un **ticket** SSE à usage unique et courte durée (`{ ticket }`) |
| GET | `/concierges/approvals/stream?ticket=` | ticket (query) | Flux **SSE** des changements d'approbation : event `changed` avec `{ concierge_id, owner_id, approval_status }`. Admin = tout ; owner = ses conciergeries. Auth par ticket éphémère (pas de JWT dans l'URL) |
| GET/POST/DELETE | `/concierges/:id/blocks[/:blockId]` | owner(own)/admin | Blocages de créneaux (maintenance/fermeture) |

### Réservations
| Méthode | Route | Auth | Description |
|---------|-------|------|-------------|
| GET | `/reservations?scope=mine\|owner\|admin` | token | Liste selon le rôle (500 au plus ; `offset` pour la suite ; `payment=due\|history\|disputable`, Lot J) |
| GET | `/reservations/counts` | token | Mêmes filtres que la liste (Lot H) : `{ total, by_status, limit }` calculés en base — un total ou des onglets se lisent ici, jamais sur la liste plafonnée |
| GET | `/reservations/:id` | cycliste/owner/admin | Détail (imbrique concierge + profil) |
| POST | `/reservations` | cyclist/admin | Création (prix calculé serveur) ; refusée (400) si le début est passé de plus de `RESERVATION_START_TOLERANCE_MINUTES` (15 min) |
| POST | `/reservations/:id/cancel` | cycliste(own)/admin | Annulation ; remboursement selon la politique (renvoie `refund_amount`, `cancellation_fee`). Lot AG : réservation payée commencée depuis plus de 15 min ⇒ 409 pour le cycliste (un admin peut encore annuler) |
| POST | `/reservations/:id/owner-cancel` | hôte du site/admin | Annulation par l'hôte (`reason`) ; remboursement intégral |
| GET | `/reservations/:id/contact-attempts` | hôte du site/admin | Tentatives de contact tracées avant un constat de non-présentation |
| POST | `/reservations/:id/contact-attempts` | hôte du site/admin | Trace une tentative (`channel` : `email` — envoyé par la plateforme —, `sms`, `phone` ; `note` facultative) ; dès l'heure de début, 5 au plus |
| POST | `/reservations/:id/no-show` | hôte du site/admin | Non-présentation après le délai de grâce et 2 tentatives de contact (`note`) ; frais plafonnés, solde remboursé. Multipart facultatif : `photo` (JPEG/PNG, 5 Mo) + `attestation=true` ⇒ barème complet, sinon frais limités à la première heure / au premier jour |
| GET | `/reservations/:id/no-show-photo` | hôte du site/admin | Photo privée du constat, en flux (`private, no-store`) ; 404 sans photo ou après purge (30 jours) |
| POST | `/reservations/:id/overstay/waive` | hôte du site/admin | Abandon d'un dépassement encore dû (`reason`) ; paiement ouvert annulé avant ; audit `overstay.waive` |
| GET | `/penalties?scope=owner\|admin&status=` | owner(own)/admin | Pénalités d'annulation des hôtes, avec déjà recouvré, reste dû et parts compensées |
| POST | `/penalties/:id/payment/intent` | hôte de la pénalité | Paiement en ligne du reste dû : marque la pénalité (`payment_intent_id`, `payment_started_at`) puis la sort de son lot non versé, recalculé ensuite (lot T : elle n'y revient pas) ; paiement abandonné libéré après 24 h ; `{ mock }` ou `{ client_secret, publishable_key, amount }` (`metadata.kind = 'penalty'`) |
| POST | `/penalties/:id/payment/confirm` | hôte de la pénalité | Vérifie le paiement et solde (`settlePenaltyPayment` : `settled`, `paid_amount`, grand-livre `host_payment`/`host_penalty`, référence `PEN-…`) ; idempotent ; audit `penalty.pay` |
| POST | `/penalties/:id/waive` | admin | Remise du reste dû d'une pénalité (`reason`) ; parts déjà compensées conservées ; lot en attente recalculé ; audit `penalty.waive` (`waived_amount`) |

### Paiements (Stripe)
| Méthode | Route | Auth | Description |
|---------|-------|------|-------------|
| POST | `/payments/:reservationId/intent` | cycliste(own)/admin | Crée/réutilise un PaymentIntent Stripe (`{ mock:true }` si Stripe désactivé) ; lot Y : un PaymentIntent déjà abouti règle la réservation sur place ⇒ 409, jamais un second paiement |
| POST | `/payments/:reservationId/confirm` | cycliste(own)/admin | Vérifie le paiement (Stripe ou mock) et règle la réservation + commission |
| POST | `/payments/:reservationId/pay` | cycliste(own)/admin | Règlement direct (mode mock uniquement) |
| POST | `/payments/:reservationId/refund` | admin | Remboursement (refund Stripe si configuré) |
| GET | `/payments/:reservationId/receipt` | cycliste(own)/admin | Reçu PDF (réservation `paid` ou `partially_refunded`, avec le montant remboursé) |
| POST | `/payments/:reservationId/overstay/intent` | cycliste(own)/admin | PaymentIntent **séparé** du dépassement dû (`metadata.kind = 'overstay'` ; `{ mock:true }` sans Stripe) ; lot Y : déjà abouti ⇒ réglé sur place, 409 |
| POST | `/payments/:reservationId/overstay/confirm` | cycliste(own)/admin | Vérifie le paiement et encaisse le dépassement (vente + commission, idempotent) |
| GET | `/payments/:reservationId/overstay/receipt` | cycliste(own)/admin | Reçu PDF du dépassement réglé ou remboursé en partie (document distinct, n° suffixé `-D`, remboursements déduits) |
| POST | `/payments/:reservationId/overstay/refund` | admin | Rembourse tout ou partie d'un dépassement encaissé (`amount?`, `reason`) : part hôte versée reprise d'abord, remboursement Stripe sur le PaymentIntent du dépassement, `recordRefund({ sale: 'overstay' })` ; audit `overstay.refund` ; → réservation + `refund_amount` |
| POST | `/payments/webhook` | signature Stripe | Webhooks Stripe : `payment_intent.succeeded` → règle la réservation, ou son dépassement si `metadata.kind = 'overstay'` (idempotent) ; `account.updated` (signé par le secret de la plateforme ou celui des comptes connectés) → met à jour le cache `payouts_enabled` du propriétaire ; d'un compte connecté, tout autre événement est ignoré ; `charge.refunded` → écrit un remboursement fait dans Stripe ; `charge.dispute.created` / `charge.dispute.closed` → gèle puis dégèle ou rembourse (P1-7b, `stripeSync.ts`). Ces trois événements visent la vente payée par ce PaymentIntent : la réservation, ou son dépassement (références `OVS-STRIPE-…` / `OVS-DISPUTE-…`). Lot Y : un paiement de dépassement abouti après l'abandon ou la prescription est rendu en entier ; `refund.failed` (ou `refund.updated` / `charge.refund.updated` au statut `failed`) → alerte et trace `payment.refund_failed` une fois. **Activer ces événements** (y compris `refund.failed`) sur l'endpoint dans le tableau de bord Stripe. |

Le paiement fonctionne en **mode réel** (clés Stripe configurées) ou en **mode mock**
(aucune clé : `intent` renvoie `{ mock:true }`, le front appelle directement `confirm`).
Le règlement (`settleReservation`) est **idempotent** : appelé par `confirm` **et** le
webhook, il ne crée qu'une seule commission et n'écrase pas un paiement déjà réglé.

### Validation (check-in / out)
| Méthode | Route | Auth | Description |
|---------|-------|------|-------------|
| GET | `/validation/reservation/:id` | concernés | Code de validation |
| POST | `/validation/check-in/pin` | owner/admin | Valide par PIN |
| POST | `/validation/check-in/qr` | owner/admin | Valide par QR |
| POST | `/validation/check-out` | owner/admin | Check-out ; dépassement dû à part après 15 min de tolérance (`surcharge`, `overstay_hours`, `billable`) |

### Avis
| Méthode | Route | Auth | Description |
|---------|-------|------|-------------|
| GET | `/reviews?concierge_id=` | public | Liste enrichie ; fiche fermée ⇒ 410, site inconnu ⇒ 404 (Lot AD) |
| GET | `/reviews/stats?concierge_id=` | public | `{ average, count }` ; mêmes 410/404 (Lot AD) |
| GET | `/reviews/can-review/:reservationId` | token | Éligibilité |
| POST | `/reviews` | cycliste | Création (réservation `completed`) |
| PATCH | `/reviews/:id` | auteur | Modification |
| DELETE | `/reviews/:id` | auteur/admin | Suppression |

### Commissions & reversements
| Méthode | Route | Auth | Description |
|---------|-------|------|-------------|
| GET | `/commissions/mine?status=&concierge_id=&reservation_id=&from=&to=&limit=&offset=` | authentifié (hôte) | Ses commissions, paginées (20 par défaut, 100 au plus), même forme que `/commissions/admin` (totaux et `counts` calculés en base) ; `concierge_id` vient du classement de l'écran Statistiques |
| GET | `/commissions/admin?status=&concierge_id=&reservation_id=&from=&to=&limit=&offset=` | admin | Lot C — toutes les commissions, paginées (100 max) : `{ commissions, total, limit, offset, totals: { earned, pending, payable, upcoming, on_hold, paid, refunded, platform_revenue }, counts }`, totaux calculés en base ; Lot AI : `pending` = `payable` (prestation rendue, `serviceRenderedWhere`) + `upcoming` (versée après la fin du créneau), `on_hold` = gelé par une contestation (compté dans `earned`) |
| GET | `/commissions/export.csv?scope=&status=` | owner/admin | Export CSV du grand-livre des commissions |
| GET | `/payouts?scope=owner\|admin&status=&limit=&offset=` | owner/admin | Lots de reversement paginés (100 max) : `{ payouts, total, limit, offset, due_total, due_count }` (`due_*` : lots en attente ou en échec du périmètre) |
| GET | `/payouts/export.csv?scope=&status=&from=&to=` | owner/admin | Export CSV des lots de reversement |
| GET | `/payouts/:id/bordereau` | owner(own)/admin | Bordereau de reversement (PDF) |
| GET | `/payouts/connect/status` | owner/admin | État du compte de versement Stripe Connect |
| POST | `/payouts/connect` | owner/admin | Démarre l'onboarding Stripe Connect (renvoie une `url`, ou `{ mock }`) |
| GET | `/payouts/unknown-transfers` | admin | Lot AB : virements Stripe (100 derniers) de lots inconnus de la base, non reconnus → `{ transfers: [{ id, payout_ref, amount, created_at }] }` ; 502 si Stripe ne répond pas |
| POST | `/payouts/unknown-transfers/:transferId/acknowledge` | admin | Lot AB : reconnaît un virement inconnu après rapprochement (`note`, 3 à 500 car.) ; 404 s'il n'est pas dans la liste ; tracé `payout.transfer_acknowledge` |
| GET | `/payouts/:id` | owner(own)/admin | Détail d'un lot + commissions incluses |
| POST | `/payouts/run` | admin | Génère les lots pour les commissions dues (`period_start?`, `period_end?`, `auto_process?`) → `201 { created, resumed, payouts }` ; lot AB : 409 tant qu'un virement Stripe de lot inconnu de la base n'est pas reconnu ; avec `auto_process`, reprend d'abord les lots restés en cours (`resumed`, lot V) comme le planificateur ; lot AA : un passage déjà en cours de la même tâche (planificateur, cron, admin — verrou commun) ⇒ 409 |
| POST | `/payouts/:id/process` | admin | Verse le lot (`pending`/`failed` → `processing` → `paid`/`failed`) ; un lot `processing` depuis plus de 10 min est repris en cherchant d'abord son virement chez Stripe (Lot Q), sinon 409 |
| POST | `/payouts/:id/retry` | admin | Relance un lot en échec (`failed` → …) |
| POST | `/payouts/:id/cancel` | admin | Annule un lot (`pending`/`failed`) et libère ses commissions, sous le verrou du lot ; 409 si un virement est en cours ou connu (Lot Q), y compris un virement que seul Stripe connaît (`transfer_group`, lot AB ; 502 si Stripe ne répond pas) |
| GET | `/commission-settings` | public | Version active (taux + frais fixe) |
| GET | `/commission-settings/history` | admin | Historique des versions |
| POST | `/commission-settings` | admin | Crée une nouvelle version (versioning). Lot AL (P2B art. 3) : une **hausse** du taux ou du forfait est programmée au plus tôt 15 jours plus tard (`effective_from` facultatif, plus proche ⇒ 400), annoncée par email aux hôtes (`hosts_notified`) ; une baisse ou un maintien s'applique tout de suite. Réponse : `status` (`in_force\|scheduled\|cancelled\|superseded`), `effective_from`. `GET /commission-settings` ajoute `scheduled` (hausse à venir ou `null`) |
| POST | `/commission-settings/:id/cancel` | admin | Lot AL : annule une version programmée avant sa prise d'effet (409 sinon) ; tracé `commission.schedule_cancel` |

### Réglages plateforme
| Méthode | Route | Auth | Description |
|---------|-------|------|-------------|
| GET | `/config` | public | Réglages effectifs : flags, tarifs proposés, offre employeur (aucun secret) |
| PATCH | `/config` | admin | Modifie un ou plusieurs réglages (clé inconnue, valeur hors bornes ou corps vide ⇒ 400) ; tracé `settings.update` (`from`/`to`). Lot AL : une hausse du barème de pénalité de l'hôte est programmée à 15 jours (`host_cancel_penalty_scheduled`, servi par `GET /config`) et annoncée aux hôtes |
| DELETE | `/config/host-penalty-schedule` | admin | Lot AL : retire la hausse programmée du barème de pénalité (409 s'il n'y en a pas) ; tracé `host_penalty.schedule_cancel` |

### Conformité d'intermédiaire (lot AL, décisions D1 et D3)
Réservé à l'admin (`/compliance`). Attestations rangées en **privé** (`evidence.ts`), jamais d'URL.

| Méthode | Route | Auth | Description |
|---------|-------|------|-------------|
| GET | `/compliance/insurance?status=&limit=&offset=` | admin | Attestations d'assurance (`pending` par défaut), paginées, avec `counts`, l'hôte (email, nom) et son statut |
| GET | `/compliance/insurance/:id/file` | admin | Fichier de l'attestation en flux (`private, no-store`, PDF en pièce jointe) ; tracé `insurance.read` |
| POST | `/compliance/insurance/:id/accept` | admin | Accepte (passage conditionnel : déjà tranchée ⇒ 409) ; tracé `insurance.accept`, hôte prévenu |
| POST | `/compliance/insurance/:id/reject` | admin | Refuse avec un motif (`reason`, 5 à 500 car.) ; tracé `insurance.reject`, hôte prévenu |
| GET | `/compliance/dac7?year=` | admin | Export CSV DAC7 : par hôte, identité et données fiscales, adresses des sites, montants nets versés, commissions et nombre de prestations par trimestre (ventes remboursées exclues ; hôte effacé lu dans l'archive légale) ; 413 au-delà du plafond ; tracé `dac7.export` |

### Signalements de contenus (lot AL, DSA art. 16)
| Méthode | Route | Auth | Description |
|---------|-------|------|-------------|
| POST | `/reports` | public (jeton facultatif) | Signale une fiche ou un avis (`target_type`, `target_id`, `category`, `description` 10 à 2 000 car., `email` exigé sans compte) ; cible inconnue ou fiche fermée ⇒ 404, signalement ouvert identique ⇒ 409, 10 par adresse et par 24 h ⇒ 429 ; accusé de réception (texte fixe) et alerte aux admins → `201 { id, status }` |
| GET | `/reports/mine` | authentifié | Signalements de la personne et leur décision |
| GET | `/reports?status=&limit=&offset=` | admin | File des signalements (`open` par défaut), paginée, avec `counts` et un résumé de la cible ; jamais l'adresse du signalant |
| POST | `/reports/:id/decide` | admin | `outcome` (`actioned\|dismissed`) et `decision` motivée (10 car. min) ; déjà tranché ⇒ 409 ; tracé `report.decide` ; signalant et, si retenu, auteur du contenu prévenus |

### Prospects employeurs
| Méthode | Route | Auth | Description |
|---------|-------|------|-------------|
| POST | `/employer-leads` | public | Demande depuis `/employeurs` (limiteur dédié, 10/fenêtre/IP). Toujours `201 { ok: true }` : un pot de miel rempli (`website`) ou un doublon (même email + entreprise < 24 h) n'écrit rien. Accusé de réception au prospect ; alerte à `LEADS_NOTIFY_EMAIL` si défini |
| GET | `/employer-leads?status=` | admin | Prospects, du plus récent (1 000 max) |
| GET | `/employer-leads/export.csv?status=` | admin | Même liste en CSV |
| PATCH | `/employer-leads/:id` | admin | Statut `new\|contacted\|qualified\|lost` ; tracé `lead.status_change` (`from`/`to`) |
| POST | `/host-leads` | public | Demande depuis `/devenir-hote` (funnel hôtes ; même limiteur et même contrat que `/employer-leads` : toujours `201 { ok: true }`, pot de miel, doublon même email + établissement < 24 h, un accusé de réception sans aucune saisie par adresse et par 24 h, alerte à `LEADS_NOTIFY_EMAIL`) |
| GET | `/host-leads?status=` | admin | Prospects hôtes, du plus récent (1 000 max) |
| GET | `/host-leads/export.csv?status=` | admin | Même liste en CSV (import CRM) ; tracé `lead.export` |
| PATCH | `/host-leads/:id` | admin | Étape `new\|contacted\|meeting\|signed_up\|lost` ; tracé `lead.status_change` (`from`/`to`) |

### Organisations (lot B2)
Rôle d'organisation lu en base à chaque requête par `requireOrgRole` (`middleware/orgRole.ts`),
jamais dans le token. Routes `/:id/*` : non-membre ou id invalide ⇒ **404** ; rôle insuffisant
ou organisation `suspended` ⇒ **403**. Toutes les écritures sont tracées (`organization.*`).

| Méthode | Route | Auth | Description |
|---------|-------|------|-------------|
| POST | `/organizations` | connecté | Crée une organisation `operator\|employer` (`pending`) ; le créateur en est `owner` |
| GET | `/organizations/me` | connecté | Mes organisations, avec mon rôle (SIRET, TVA, email de facturation à `null` hors owner/billing — lot W) |
| GET | `/organizations?status=` | admin | File de validation / annuaire (nombre de membres et de sites) |
| PATCH | `/organizations/:id/status` | admin | `active` (validation) ou `suspended` ; `from`/`to` audités |
| GET | `/organizations/:id` | membre | Détail + mon rôle ; coordonnées de facturation servies aux seuls owner et billing (`serializeOrganizationForMember`, lot W) |
| GET | `/organizations/:id/members` | owner, manager | Membres (email, nom, rôle) |
| POST | `/organizations/:id/invitations` | owner, manager | **Lot B** — invite une adresse email (201, même réponse qu'il existe un compte ou non ; email envoyé ; 409 si déjà membre ou invitation en attente ; 403 si l'organisation n'est pas validée) ; seul un owner invite un owner ; validité 14 j, 50 en attente au plus ; **Lot X** : 3 invitations par adresse (toutes organisations) et 50 par organisation sur 24 h ⇒ 429, sans email |
| GET | `/organizations/:id/invitations` | owner, manager | Invitations en attente |
| DELETE | `/organizations/:id/invitations/:invitationId` | owner, manager | Retire une invitation (un manager ne retire pas celle d'un owner) |
| GET | `/organizations/invitations/mine` | connecté | Invitations en attente adressées à mon email (`email_verified`, `invitations`) |
| POST | `/organizations/invitations/:invitationId/accept` | invité·e | Rejoint l'organisation (email du compte = email invité **et vérifié**, sinon 404 / 403 ; close ⇒ 410) |
| POST | `/organizations/invitations/:invitationId/decline` | invité·e | Refuse l'invitation |
| PATCH | `/organizations/:id/members/:userId` | owner | Change un rôle — jamais le sien (400) ; le dernier owner **actif** reste owner (400 ; Lot X : vérifié sous verrou de l'organisation) |
| DELETE | `/organizations/:id/members/:userId` | membre (soi) / owner, manager | Retire un membre ; un manager ne retire pas un owner ; le dernier owner **actif** ne part pas (Lot X : garde sous verrou, deux retraits croisés n'en laissent passer qu'un) |
| GET | `/organizations/:id/sites` | membre | Sites (conciergeries) rattachés |
| POST | `/organizations/:id/sites` | owner, manager | Rattache une conciergerie **dont l'appelant est propriétaire** (409 si déjà rattachée ailleurs) |
| DELETE | `/organizations/:id/sites/:conciergeId` | owner, manager | Détache un site |

### Pass en abonnement (lot B3)
Un pass mensuel ou annuel est un **abonnement Stripe** au prix du site (D1 : mensuel =
`monthly_rate`, annuel = 10 × `monthly_rate`). Chaque **facture payée** crée une
**réservation-période** (`reservations.pass_id`, `stripe_invoice_id` **unique**) réglée par
`recordSale` (`settlement.ts`) — commission + grand-livre, comme une réservation ponctuelle —
avec son code de validation (l'accès). Webhooks : `invoice.paid` (période écrite une seule
fois), `invoice.payment_failed` (pass `past_due`, aucune nouvelle période),
`customer.subscription.deleted` (pass `cancelled`). **Activer ces trois événements** sur
l'endpoint Stripe. Mode mock (dev/test) : la première période est payée à la souscription.

| Méthode | Route | Auth | Description |
|---------|-------|------|-------------|
| POST | `/passes` | connecté | `{ plan_code: monthly\|yearly, concierge_id, immediate_start: true }` (lot AM, L221-25 : sans la demande de démarrage immédiat ⇒ 400 ; horodatée en `immediate_start_requested_at`) ⇒ abonnement `default_incomplete` + `client_secret` de la 1re facture et `publishable_key` (`null` en mock) ; 409 si un pass est déjà ouvert sur ce site, ou si le site est complet sur la première période (un pass `pending` y retient sa place 30 min, comptée par `/availability` et `POST /reservations`) ; 400 si le site n'a pas de `monthly_rate` ; 403 si les pass sont désactivés (`passes_enabled`, lot Z) |
| GET | `/passes/mine` | connecté | Mes pass (formule, site, statut, période, `auto_renew`, `access_revoked` — accès coupé sur incident, booléen sans motif, lot Z ; `withdrawal` — fin du délai de rétractation, démarrage immédiat demandé, date et type d'une rétractation, `available` = ce que le bouton propose, lot AM) |
| POST | `/passes/:id/payment` | titulaire | Rouvre le paiement d'un pass `pending` (abandonné) ou `past_due` (autre carte) : `client_secret` de la facture ouverte, `publishable_key`, `amount` ; 409 si rien à payer, déjà payé ou demande expirée |
| POST | `/passes/:id/cancel` | titulaire | Fin de période (`cancel_at_period_end`) ; immédiate si jamais payé ; 404 pour un autre compte ; 409 si le paiement d'un pass `pending` vient d'aboutir |
| POST | `/passes/:id/withdraw` | titulaire | Lot AM (D4) : rétractation dans les 14 jours de la souscription, ou résiliation immédiate d'un pass annuel reconduit sans rappel (L215-1, `free_termination_since`). Abonnement Stripe arrêté, pass `cancelled` (fin = date de la demande), chaque période payée remboursée par `refundReservation({ passPeriod: true })` sur le paiement de sa facture, moins les jours entamés (rien n'est dû sans demande de démarrage immédiat) ; accusé de réception par email ; `{ pass, kind, refunded, retained }`. Rejouable (date posée une fois, mêmes montants, clé `withdraw_…`) ; 409 hors délai ; 502 si Stripe n'arrête pas l'abonnement (demande gardée) |

### Console opérateur (lot C1)
Organisation de type `operator` uniquement (sinon 404), membre requis (`requireOrgRole`, non-membre ⇒ 404).
Chaque indicateur est **une requête pour tous les sites** (agrégats, pas de N+1). Occupation = réservations
`confirmed`/`in_progress` en cours maintenant ; revenu net = part hôte des commissions des 30 derniers jours,
remboursements exclus ; « à verser » = commissions `pending`. Index `reservations(concierge_id, start_date)`.

| Méthode | Route | Auth | Description |
|---------|-------|------|-------------|
| GET | `/operator/:id/overview` | membre | Sites, capacité, occupation actuelle, pass actifs, litiges ouverts, revenu net/brut 30 j, montant à verser |
| GET | `/operator/:id/sites?limit=&offset=` | membre | Sites paginés (≤ 100) avec occupation, pass actifs, revenu net 30 j |
| GET | `/operator/:id/sites/:siteId` | membre | Fiche : tarifs, annulation, activité ; `team` (avec emails) **seulement pour owner/manager** ; site d'une autre organisation ⇒ 404 |

### Accès aux sites par pass (lot C2)
`server/src/access.ts` — entrée sur un site avec un pass, **y compris sans réseau**. Rien de secret dans le QR :
- **QR** = jeton signé **Ed25519** `BC1.<charge>.<signature>` + code TOTP du moment (`BC1.<charge>.<signature>.<123456>`).
  Charge `{pass, site, exp, kid}`, `exp` = fin de la période payée du pass. Le code TOTP (6 chiffres, 30 s,
  `auth/totp.ts`) rend une capture d'écran inutilisable.
- **PIN** = ce même code, tapé à la main. Secret du pass = `HMAC-SHA256(clé PIN du site, pass_id)[0..20]` ; clé du
  site = `HMAC(clé PIN maître, site_id)` en version 0, `HMAC(clé PIN maître, site_id:v<n>)` ensuite. Le cycliste
  reçoit le secret de **son** pass, l'appareil de contrôle la clé du **site** (il retrouve n'importe quel pass du
  site hors ligne).
- **Rotation (Lot K)** : chaque départ du personnel d'un site (membre `owner`/`manager`/`staff` retiré ou parti,
  rôle passé à `billing`, compte effacé, site détaché de l'organisation) ajoute une version à
  `site_pin_key_rotations` (`rotateSitePinKeys`, tracé `access.pin_key_rotate`). Une entrée est vérifiée avec la
  version en vigueur à son heure (`pinKeyVersionAt`) : une entrée hors ligne antérieure reste valable. Le cycliste
  reçoit son nouveau secret à la prochaine ouverture en ligne de « Mon accès ».
- **Clés** dérivées par HKDF de `ACCESS_SECRET` (**obligatoire en production**, lot L ; en développement, à
  défaut `JWT_ACCESS_SECRET`) : stables entre redémarrages. Une seule clé (`kid`) : changer le secret invalide tous les QR jusqu'au
  prochain rafraîchissement en ligne.
- **Le serveur reste juge** : `verifyAccess` est la seule écriture d'une entrée (`access_entries`) ; une entrée
  acceptée hors ligne est **revalidée** à la resynchronisation (`occurred_at`, 7 jours au plus). Unicité
  `(pass_id, totp_counter)` ⇒ un même QR/PIN ne sert qu'une fois (rejeu), même entre deux appareils.
- **Habilitation** (relue en base) : admin, hôte du site, ou membre `owner`/`manager`/`staff` de l'organisation
  non suspendue du site ; révocation : admin, hôte, `owner`/`manager`. Ailleurs ⇒ 403.
- **Ouvre la porte** : pass `active` ou `past_due`, dans `[starts_at, ends_at)`, sans `access_revoked_at` antérieur.

| Méthode | Route | Auth | Description |
|---------|-------|------|-------------|
| GET | `/access/passes/:passId/credential` | titulaire | `token` signé, `pin_secret` (base64url), `expires_at` ; pass sans accès ⇒ 409 |
| POST | `/access/verify` | personnel du site | `{site_id, qr \| pin, occurred_at?}` ⇒ `{granted, entry_id, pass_id, method, offline}`. 400 QR falsifié/illisible ou horodatage hors fenêtre, 404 PIN inconnu, 409 mauvais site / expiré / révoqué ou inactif / code périmé / rejeu. Un refus à la resynchronisation est tracé `access.offline_rejected` |
| GET | `/access/sites/:siteId/offline` | personnel du site | Paquet hors ligne : `public_key`, `kid`, `site_pin_key` et `pin_key_version` (Lot K), `passes` valides, `revoked` (révoqués ou résiliés non expirés), `refresh_before` (24 h) |
| POST | `/access/passes/:passId/revoke` \| `/restore` | gestionnaire du site | Coupe / rétablit l'accès sur incident (`reason` obligatoire, audit `access.revoke` / `access.restore`) |

**Côté appareil (C2b)** — `src/lib/access.ts` (WebCrypto, sans dépendance) refait les calculs du serveur :
- **`/acces`** (`PassAccess.tsx`, cycliste) : recharge en ligne les identifiants de chaque pass qui ouvre un site
  (`opensNow`, même règle que `entitled`) et les garde en `localStorage` (`bc_access_cards`, par compte) ; affiche le
  QR (`token` + code du moment, via `qrcode`) et le PIN, renouvelés toutes les 30 s, **sans réseau** ni session
  restaurée. Un pass coupé (409 au rechargement) disparaît de l'appareil. Le QR encode un **lien**
  `<origine>/controle#qr=<jeton>` (`buildQrUrl`), que l'appareil photo d'un iPhone (Safari n'a pas
  `BarcodeDetector`) ou de tout téléphone ouvre directement.
- **`/controle`** (`AccessCheck.tsx`, personnel) : sites de l'hôte et de ses organisations opérateur (rôle
  owner/manager/staff, première page de 100 sites) ; paquet hors ligne en cache (`bc_access_bundle:<site>`), rafraîchi
  à chaque ouverture en ligne. En ligne, `POST /access/verify` décide. Sans réseau (`navigator.onLine` faux, ou requête
  sans réponse sous 6 s), `checkOffline` vérifie la signature **Ed25519** (clé publique du paquet), le `kid`, le site, `exp`, la
  liste `revoked` et le code (secret dérivé de `site_pin_key`) ; il refuse un paquet périmé (`refresh_before`) et un
  rejeu local (même pass, même pas TOTP déjà en file). Un QR signé dont le pass est absent du paquet (souscrit après)
  est accepté sur signature. L'entrée part en file (`bc_access_queue`) ; au retour du réseau (événement `online`,
  ouverture de la page, bouton), chaque entrée est rejouée avec son `occurred_at` : succès ⇒ retirée ; 400/403/404/409
  ⇒ listée « refusée par le serveur » (`bc_access_rejects`, 50 dernières) ; réseau, 401, 429, 5xx ⇒ réessai plus tard.
  Après un contrôle réussi en ligne, un gestionnaire peut couper l'accès du pass (motif obligatoire).
  **Lien scanné** : à chaque fragment `#qr=…` (ouverture de la page ou nouveau lien dans l'onglet), la page retire le
  fragment de l'adresse en une navigation (`replace`), se place sur le site annoncé par le jeton s'il fait partie des
  siens (`qrSiteId`, lecture non vérifiée : la signature reste contrôlée par le serveur ou `checkOffline`), préremplit
  le champ et vérifie. Champ et caméra passent par `parseQrInput` (jeton `BC1.…` brut, lien `#qr=` ou `?qr=`) ; le
  reste ⇒ « QR code invalide » sans appel. Le jeton ne quitte jamais le navigateur dans une URL (fragment). Sans compte
  ni paquet en cache : `<Navigate to="/auth" state={{ from }}>` avec le lien complet ; `Auth.tsx` y revient après
  connexion ou inscription (`returnPath` : chemin commençant par `/`, jamais `//` ni URL absolue).
- **Déconnexion** (`signOut`) : `clearAccessSecrets` efface les secrets PIN des pass et les clés PIN des sites ; la
  file (codes à usage unique déjà présentés) est gardée pour être synchronisée.
- Le QR est lu comme du **texte** (douchette ou application de scan qui saisit son contenu, comme
  `/owner/validation`) : pas de lecture caméra dans la page.

### Litiges
| Méthode | Route | Auth | Description |
|---------|-------|------|-------------|
| POST | `/disputes` | cycliste | Ouvre un litige sur sa réservation payée (`reservation_id`, `reason`) |
| GET | `/disputes?scope=mine\|owner\|admin&status=open\|closed\|resolved\|rejected&limit=&offset=` | cycliste/hôte/admin | Litiges paginés : `{ disputes, total, limit, offset, counts: { open, closed } }` (20 par défaut, 100 au plus ; `closed` = résolus ou rejetés ; l'hôte ne voit pas l'identité du plaignant ; Lot O : `reservations.acquired_amount` = reste payé) |
| GET | `/disputes/:id` | cycliste(own)/admin | Détail d'un litige |
| POST | `/disputes/:id/resolve` | admin | Résout avec remboursement (`refund_amount` total/partiel, plafonné au reste payé, aussi sur une réservation `partially_refunded` ; `resolution?`) |
| POST | `/disputes/:id/reject` | admin | Rejette le litige (`resolution?`, aucun remboursement) |

### Admin
| Méthode | Route | Auth | Description |
|---------|-------|------|-------------|
| GET | `/admin/stats` | admin | Agrégats dashboard |
| GET | `/admin/reports?months=` | admin | KPIs + séries mensuelles (GMV, commission, reversements) + réservations par statut + top conciergeries |
| GET | `/admin/reports/export.csv?months=` | admin | Série mensuelle et totaux de la période affichée, en CSV (même format que les autres exports comptables) |
| GET | `/admin/ledger?type=&account=&from=&to=&limit=&offset=` | admin | Journal du grand-livre + soldes par compte + réconciliation |
| GET | `/admin/ledger/export.csv` | admin | Export CSV du grand-livre |
| GET | `/admin/reconciliation/stripe?from=&to=` | admin | Rapprochement lecture seule avec Stripe (encaissements, remboursements, périodes de pass, transferts) ; 30 derniers jours par défaut |
| GET | `/admin/integrations` | admin | Page Intégrations (`integrations.ts`) → `{ environment, services: [{ id, label, status: active\|test\|mock\|disabled, details, testable }], readiness: [{ id, label, required, ok, hint }] }`. Lecture de la configuration de l'instance : **aucune valeur de secret** n'en sort, rien ne s'y modifie (les clés restent dans l'environnement). `readiness` rejoue les gardes `assertProduction*` comme en production (`required` : dont `TRUST_PROXY` et les tâches périodiques — `RUN_SCHEDULERS` ou `CRON_TOKEN`, lot AJ) et signale les réglages recommandés (images partagées avec Redis, jeton des métriques) |
| POST | `/admin/integrations/:id/test` | admin | Test sans effet de bord d'un service : `database` (`SELECT 1`), `stripe` (lecture du solde), `email` (à l'admin lui-même), `push` (à ses propres appareils), `storage` (images et preuves : HeadBucket S3 ou dossier inscriptible), `redis` (PING) → `{ ok, message, duration_ms }` ; une panne du service répond 200 avec `ok: false` ; service sans test (non configuré, `tracing`, `jobs`) ⇒ 409, inconnu ⇒ 404 ; tracé `integration.test` (`{ ok }`) ; Lot AH : 5 tests d'un même service par admin sur 10 min, au-delà 429 |
| GET | `/admin/users?q=&role=&limit=&offset=` | admin | Utilisateurs + rôle, paginés (100 max) ; `q` cherche dans l'email et le nom, `role` filtre : `{ users, total, limit, offset, active }` (`active` : comptes non effacés de la plateforme) |
| PATCH | `/admin/users/:id/role` | admin | Change le rôle (tracé au journal d'audit) |
| GET | `/admin/audit-logs?action=&target_type=&from=&to=&limit=&offset=` | admin | Journal d'audit des actions sensibles (le plus récent d'abord) ; date invalide 400 (Lot N) |
| GET | `/admin/audit-logs/export.csv?action=&target_type=&from=&to=` | admin | Export CSV du journal, filtres compris ; 413 au-delà de 20 000 lignes (jamais tronqué) ; tracé `audit.export` (Lot N) |
| POST | `/admin/retention/run` | admin | Purge de conservation immédiate (tracée `retention.run`) → `{ refresh_tokens, password_reset_tokens, email_verification_tokens, organization_invitations, access_entries_deleted, audit_logs_cleared, legal_archive_kyc_cleared, legal_archive_deleted, no_show_photos_deleted, orphan_uploads_deleted, policy }` ; lot AA : un passage déjà en cours de la même tâche (planificateur, cron, admin — verrou commun) ⇒ 409 |
| GET | `/admin/legal-archive/:userId` | admin | Identité légale gardée d'un hôte dont le compte a été effacé (lecture tracée `legal_archive.read`, `no-store`) ; 404 sinon |
| POST | `/admin/reminders/run` | admin | Envoie les rappels de réservation dus et les relances de dépassements impayés (manuel/cron) → `{ sent, overstay_reminders, overstays_written_off, no_show_relets_credited, app_refunds_recovered, penalties_invoiced, penalties_noticed, penalty_payments_released }` (prescription des dépassements, places relouées, facture et mise en demeure des pénalités, paiements de pénalité abandonnés libérés — lot T) ; lot V : même passage que le planificateur (`runReminderCycle`), une étape en échec n'arrête plus les suivantes ⇒ 500 qui la nomme ; lot AA : un passage déjà en cours de la même tâche (planificateur, cron, admin — verrou commun) ⇒ 409 |
| GET | `/admin/sanctions` | admin | Sites à ≥ 2 annulations d'hôte sur 90 j, procédures ouvertes, suspensions (`cancellations`, `owner_accepted_terms`, `suspensions_12_months`) |
| GET | `/admin/overstays?status=&limit=` | admin | Dépassements par statut (`pending` par défaut, `paid`, `partially_refunded`, `refunded`, `waived`) → `{ count, amount, overstays }` ; impayés du plus ancien au plus récent ; chaque ligne porte `overstay_restricted` et `manual_follow_up` (≥ 50 € après mise en demeure) |
| POST | `/admin/reservations/expire-pending/run` | admin | Annule les réservations `pending` impayées échues et clôt les demandes de pass jamais payées depuis 23 h (manuel/cron) → `{ expired, expired_passes }` ; lot AA : passage déjà en cours ⇒ 409 |

### Owner
| Méthode | Route | Auth | Description |
|---------|-------|------|-------------|
| GET | `/owner/stats?months=` | owner/admin | KPIs + séries mensuelles **scopés au propriétaire** (revenu net, GMV, reversé, en attente, réservations par statut, prochaines arrivées, revenu par conciergerie) ; Lot AI : `totals.on_hold`, part du revenu net gelée par une contestation bancaire |

### Uploads
| Méthode | Route | Auth | Description |
|---------|-------|------|-------------|
| POST | `/uploads/images` | owner/admin | Envoi multipart (`files`, jusqu'à 8) ; renvoie `{ urls: [...] }`. Lot N : inscrit dans `uploaded_images`, 60 images par compte et par 24 h (429) ; image non rattachée à une fiche purgée après 24 h (`purgeOrphanUploads`) |
| GET | `/uploads/:file` | public | Sert le fichier statique depuis le disque (driver `local` uniquement) |

### Web Push
| Méthode | Route | Auth | Description |
|---------|-------|------|-------------|
| GET | `/push/public-key` | public | Clé publique VAPID (`{ key }` ; vide si push désactivé côté serveur) |
| POST | `/push/subscribe` | token | Enregistre/rafraîchit l'abonnement de cet appareil (`{ endpoint, keys: { p256dh, auth } }`) |
| POST | `/push/unsubscribe` | token | Supprime l'abonnement de cet appareil (`{ endpoint }`) |

#### Tâches lancées par un cron externe (`/api/jobs`, lot V)

Jeton de tâche, pas de compte : `Authorization: Bearer <CRON_TOKEN>`. `CRON_TOKEN` vide ⇒ 404
(voie fermée) ; mauvais jeton ⇒ 401 ; passage de la même tâche déjà en cours sur l'instance ⇒
409 ; tâche inconnue ⇒ 404 ; une étape en échec ⇒ 500 (`error` nomme l'étape, les compteurs
suivent). Chaque tâche fait **le passage du planificateur** (`scheduler.ts`).

| Méthode | Route | Accès | Description |
|---|---|---|---|
| POST | `/jobs/:job` | jeton `CRON_TOKEN` | `payouts` → `{ created, resumed, processed }` (lots créés, lots restés en cours repris — lot Q —, versés si `PAYOUT_AUTO_PROCESS` ; tracé `payout.run`, `source: 'cron'`) ; `reminders` → même réponse que `/admin/reminders/run` ; `expire-pending` → `{ expired, expired_passes }` ; `retention` → même réponse que `/admin/retention/run` (tracé `retention.run`) ; lot AA : un passage déjà en cours de la même tâche (planificateur, cron, admin — verrou commun) ⇒ 409 |

L'envoi passe par `multer` en **mémoire** (noms UUID, filtre MIME `image/jpeg|png|webp|gif`,
taille par fichier plafonnée à `UPLOAD_MAX_BYTES`, déf. 5 Mo). Chaque image est ensuite
**décodée et ré-encodée** côté serveur (`server/src/images.ts`, `reencodeImage`, via `sharp`)
avant stockage : cela rejette les non-images / polyglotes, **supprime les métadonnées**
(EXIF/GPS) et **fait confiance au format réel** détecté (et non au MIME déclaré ; les SVG sont
refusés). Le buffer propre est confié à une couche de stockage abstraite
(`server/src/storage.ts`, `putImage`) pilotée par `STORAGE_DRIVER` :

- **`local`** (défaut) : écriture sous `UPLOAD_DIR` (déf. `server/uploads`, ignoré par git),
  servie en statique via `express.static` ; renvoie un chemin relatif `/uploads/<uuid>.<ext>`.
- **`s3`** : upload vers un bucket **S3-compatible** (AWS S3 ou **MinIO**) via `@aws-sdk/client-s3`
  (importé dynamiquement, chargé seulement si le driver est actif) ; renvoie une URL absolue
  `S3_PUBLIC_URL/<uuid>.<ext>`. Requiert `S3_BUCKET` + `S3_PUBLIC_URL` ; pour MinIO, renseigner
  `S3_ENDPOINT` et `S3_FORCE_PATH_STYLE=true`. Lot AJ : chaque appel S3 (images et preuves) a un délai
  de 10 s, 3 s de connexion et un seul nouvel essai (`s3ClientOptions`, `s3Options.ts`). Sans clés explicites, la chaîne de credentials
  AWS standard (rôle IAM, `~/.aws`…) s'applique.

Le contrat ne change pas selon le driver : `concierge_services.images` stocke des chaînes
(relatives ou absolues) ; le front les résout via `assetUrl` (une URL absolue est renvoyée
telle quelle). Le driver `s3` est recommandé en production **multi-instances** (les photos
sont partagées entre réplicas au lieu de vivre sur le disque local d'un seul nœud).

## 8. Règles de calcul

- **Prix réservation** (`reservations.ts`, `computeTotal`) : paliers dégressifs choisis
  côté serveur à partir de la durée. `heures = ceil((fin−début)/1h)`, `jours =
  ceil(heures/24)` ; `< 24h` → `heures × hourly_rate` ; `< 7 j` → `jours × daily_rate` ;
  `< 30 j` → `ceil(jours/7) × weekly_rate` ; `≥ 30 j` → `ceil(jours/30) × monthly_rate`.
  Quand un tarif (`weekly_rate`/`monthly_rate`) est absent, le calcul retombe sur le
  palier inférieur disponible (mensuel→hebdo→journalier). Le client n'envoie jamais le
  montant. Si le réglage `hourly_enabled` est désactivé, une réservation qui tomberait au
  palier horaire (`heures < 24`) est refusée (`403`) ; un pass de 30 jours reste possible.
- **Annulation cycliste** (`reservations.ts`, `/reservations/:id/cancel`) : refusée si
  `in_progress`/`completed`/`cancelled`. Une réservation `pending` non payée est annulée
  sans frais. Pour une réservation payée : `heures_avant_début = (début − now)/1h` ;
  `taux_frais = heures_avant_début ≥ cancellation_cutoff_hours ? 0 :
  min(1, cancellation_fee_rate)` ; `remboursement = round(reste_acquis × (1 − taux_frais))`,
  où `reste_acquis = platform_amount + owner_payout_amount` (le total, moins un éventuel
  remboursement partiel antérieur ; une réservation `partially_refunded` s'annule donc
  aussi). Si Stripe est configuré et le remboursement > 0, un refund est émis. L'écriture
  passe par `recordRefund` (`refunds.ts`, règle `prorata`) : la réservation passe
  `cancelled`, `payment_status = partially_refunded` dès que des frais sont retenus
  (`refunded` sans frais, `paid` inchangé à 100 % de frais) ; la commission est réduite
  au prorata (l'hôte garde sa part nette des frais, elle reste due) ou passe `refunded`
  si rien n'est retenu. Le créneau est libéré. La réponse renvoie `refund_amount` et
  `cancellation_fee`.
- **Remboursements** (`refunds.ts`) : `recordRefund` est la **seule** écriture d'un
  remboursement (annulation, litige, remboursement admin) — statut de paiement, commission
  et grand-livre dans la transaction de l'appelant, après l'appel Stripe. Règles :
  `prorata` (plateforme et hôte rendent la même proportion ; annulation, admin) ou
  `owner_first` (litige). Reste acquis nul ⇒ `refunded` ; sinon `partially_refunded`.
  Une commission remboursée rattachée à un lot **pas encore versé** (`pending`/`failed`) en
  est détachée et le lot recalculé (montant figé au rattachement), annulé s'il se vide ; le
  lot suivant reprend ce qui reste dû. Lot en cours de virement (`processing`) ⇒ 409 avant
  tout appel Stripe (`assertRefundable`).
  **Clawback** (`clawbackOwnerShare`, P1-14) : si la part hôte a déjà été versée, elle est
  reprise sur le transfert Stripe du lot (`transfers.createReversal`, clé d'idempotence
  `clawback_<commission>_<reste acquis>_<montant>`) **avant** le remboursement du cycliste ;
  refus de Stripe ou lot sans transfert ⇒ 409, aucun remboursement émis (traitement manuel).
  Mode mock : la reprise ne vit qu'au grand-livre (`owner_paid −`).
  **Lot Q** : la reprise porte `metadata.acquired` ; une reprise du même état jamais suivie d'un
  remboursement écrit (`transfers.listReversals`) est réutilisée si elle a le bon montant, rendue
  sinon. Si le remboursement Stripe échoue après la reprise, elle est rendue à l'hôte
  (`returnClawback` : virement `clawback_return_<reprise>`, reprise marquée `returned`), tracé
  `payment.clawback_returned` / `payment.clawback_unreturned`.
  **Lot AB** : seulement sur un refus **certain** (`stripeOutcomeUnknown`, `stripeErrors.ts` :
  coupure, 5xx, 409, 429 = résultat inconnu). Sur un résultat inconnu, la reprise est gardée et
  inscrite dans `pending_clawbacks` (`keepOrGiveBackClawback`, tracé `payment.clawback_kept`) ;
  la route répond 502 « réessayez » et le nouvel essai retombe sur la même reprise et la même
  clé de remboursement. `resolvePendingClawbacks` (tâche des rappels, `pending_clawbacks_returned`)
  la tranche passé `APP_REFUND_GRACE_MS` : `used` si un remboursement écrit porte son id, gardée
  tant qu'un remboursement de l'application n'est pas écrit, sinon rendue à l'hôte. Une reprise
  déjà rendue ne rejoue plus sa clé : la suivante prend `…_r<n>`.
  **Lot AG** : la reprise elle-même est classée de même — refus certain ⇒ 409 ; résultat inconnu ⇒
  relue par `listReversals` (trouvée, elle sert), sinon 502 « réessayez »
  (`CLAWBACK_OUTCOME_UNKNOWN_MESSAGE`) et alerte des admins, jamais « refusée ». Côté webhook,
  `tryClawback` laisse remonter ce 5xx : rien n'est écrit, Stripe relivre. Le virement de retour
  porte le groupe `clawback_return_<reprise>` ; `clawbackReturnTransfer` le cherche avant tout
  retour (`returnClawback`) et avant toute réutilisation : une reprise rendue dont le marquage a
  échoué n'est ni réutilisée, ni rendue deux fois (au-delà des 24 h de la clé).
- **Synchronisation Stripe** (`stripeSync.ts`, P1-7b) : les remboursements émis par
  l'application portent `metadata.source = bikeconciergerie` (`APP_REFUND_METADATA`).
  `charge.refunded` ⇒ `syncExternalRefunds` écrit, via `recordRefund` (règle `prorata`,
  reprise de la part hôte si versée — un refus est signalé, pas bloquant), le montant
  manquant = min(remboursements Stripe non marqués − déjà synchronisés, total Stripe −
  total écrit, reste acquis), référence `STRIPE-<payment_intent>`. `charge.dispute.created`
  ⇒ commission `pending` → `on_hold` (détachée de son lot non versé, exclue de
  `runPayouts`), audit + email aux admins. `charge.dispute.closed` : gagnée ⇒ `pending` (sous verrou, depuis `on_hold` seulement — Lot AC) ;
  perdue ⇒ remboursement du montant contesté, référence `DISPUTE-<id>`. Chaque écriture se
  fait sous `pg_advisory_xact_lock` par réservation : un webhook rejoué n'écrit jamais deux
  fois. Échec ⇒ 500, Stripe rejoue. Les frais de contestation Stripe ne sont pas comptabilisés.
- **Paiement / settlement** (`payments.ts`) : `settleReservation` est idempotent pour une
  réservation déjà payée (une seule commission, une seule écriture), mais **refuse (409)**
  une réservation `cancelled` ou `refunded`/`partially_refunded` : le settlement ne
  ressuscite jamais une réservation. `/intent`, `/confirm` et `/pay` appliquent la même
  garde. En production, le mode mock est interdit : le serveur refuse de démarrer sans
  `STRIPE_SECRET_KEY` (`assertProductionPayments`, `env.ts`), sauf
  `ALLOW_MOCK_PAYMENTS=true` explicite, ni avec une clé mais sans `STRIPE_WEBHOOK_SECRET`
  valide (`whsec_…`).
- **Commission** (`payments.ts`) : au paiement, `commission = min(total, round(total ×
  taux + frais_fixe))`, `owner_payout = total − commission` ; taux et frais issus de la
  version `commission_settings` active, et stockés sur la ligne `commissions`.
- **Remboursement** (`payments.ts`) : un admin appelle `/refund` ; si Stripe est
  configuré, un refund est émis avant toute mutation ; la réservation passe
  `payment_status = refunded` / `status = cancelled`, la commission passe `refunded`
  (exclue des reversements) et le créneau est libéré. `/refund` rembourse **le total** ;
  les remboursements partiels passent par l'arbitrage d'un litige.
- **Reversements automatiques** (`payouts.ts`) : `runPayouts()` regroupe les commissions
  `pending` **non encore rattachées** (`payout_id = null`), d'un montant > 0 et dont la
  **prestation est rendue** (Lot AC, `serviceRenderedWhere` : fin du créneau passée, réservation
  `completed`/`cancelled`, période de pass ou dépassement) par
  propriétaire en un `Payout` (`pending`, `amount` **recalculé depuis les commissions
  réellement rattachées**). Le rattachement est un **compare-and-set** (`payoutId IS NULL`
  dans le `updateMany`) : deux exécutions concurrentes ne peuvent pas batcher la même
  commission ; celle qui n'obtient rien **supprime son lot vide**. `processPayout()`
  (depuis `pending`, `failed`, ou un `processing` bloqué depuis plus de 10 min) **réserve
  d'abord le lot** (`updateMany` conditionnel `pending|failed → processing`, `attempts + 1`) :
  deux admins, ou le scheduler et un clic, ne peuvent pas le verser deux fois. Il revérifie
  ensuite que toutes les commissions sont encore `pending` — sinon le lot passe `failed`
  avec un motif. Sinon le transfert est émis avec une **clé d'idempotence** `payout_<id>`,
  son `stripe_transfer_id` est stocké **dès sa création**, puis le lot passe `paid`, les
  commissions `paid` et l'écriture de grand-livre est écrite. Un crash entre le transfert
  et la finalisation est donc repris **sans re-transfert**. `cancelPayout()` détache les
  commissions (`payout_id = null`) pour re-batchage. Un compteur `attempts` suit les
  tentatives. Génération manuelle (`/payouts/run`) ou périodique via le scheduler
  in-process opt-in (`scheduler.ts`, `PAYOUT_INTERVAL_MS`). Sans danger sur plusieurs
  instances (rattachement gardé, prise atomique, clé d'idempotence Stripe) ; en multi-instances,
  `RUN_SCHEDULERS=false` partout sauf sur une (lot R) évite le travail en double.
  **Versement** (`disburse`, `payouts.ts`) : sans clé Stripe, mode mock (succès) ; avec
  Stripe, un **transfer Stripe Connect** est émis vers le **compte connecté** du
  propriétaire (`profile.stripe_account_id`, onboardé via `/payouts/connect`) — échec du
  lot avec motif si le compte n'est pas configuré, **pas encore activé**
  (`payouts_enabled` faux) ou si le transfert échoue. Le transfert a lieu **entre deux
  transactions courtes** (jamais pendant une transaction ouverte). Le flag `payouts_enabled`
  est mis en cache sur le profil (`payouts_enabled` et capacité `transfers` active,
  `connectAccountReady`) et rafraîchi par le webhook `account.updated` (endpoint « comptes
  connectés », `STRIPE_CONNECT_WEBHOOK_SECRET`). **Lot L** : tant que le cache dit « pas prêt »,
  `refreshConnectAccount` relit le compte chez Stripe — `/payouts/connect/status` (retour
  d'inscription) et avant de refuser un virement ; un compte prêt n'est pas relu.
- **Litiges** (`disputes.ts`) : un cycliste ouvre un litige sur sa réservation payée
  (un seul litige `open` à la fois). L'admin **résout avec remboursement** `R` (partiel
  ou total, refund Stripe) ou **rejette**. Impact commission : `R` est prélevé d'abord
  sur `owner_payout_amount` puis, en cas de dépassement, sur `platform_amount`
  (`= commission_amount`), gardant `owner_payout + platform = total − R`. Un remboursement
  **total** annule la réservation (`cancelled`/`refunded`), passe la commission `refunded`
  et libère le créneau ; un remboursement **partiel** met la réservation en
  `partially_refunded` et ajuste les montants de la commission. Un litige sur une
  réservation déjà `partially_refunded` se tranche sur le reste payé (au-delà : 400).
  Si la commission a déjà été **reversée** (`paid`), la part hôte est d'abord reprise sur le
  transfert Stripe du lot (P1-14, voir Remboursements) ; refus de Stripe ⇒ 409, rien n'est émis.
- **Grand-livre** (`ledger.ts`) : chaque événement financier écrit, dans sa transaction,
  une écriture signée par compte via `recordLedger`. Paiement : `gmv +total`,
  `platform_commission +commission`, `owner_payable +owner_payout`. Versement :
  `owner_payable −montant`, `owner_paid +montant`. Remboursement/annulation : `refund
  +remboursé`, reprise de la commission (`platform_commission −`, part owner reprise de
  `owner_payable` si due, sinon `owner_paid` — clawback). Annulation : la part
  plateforme des frais retenus passe de `platform_commission` à `cancellation_fee`
  (même montant, autre compte), y compris à 100 % de frais. **Réconciliation** : `gmv − refund ==
  platform_commission + owner_payable + owner_paid + cancellation_fee + host_penalty` (vérifié par
  `summarizeLedger`). Journal immuable (jamais modifié/supprimé).
- **Rapprochement avec Stripe** (`stripeReconciliation.ts`, `GET /admin/reconciliation/stripe`) :
  la réconciliation du grand-livre est interne (équilibrée par construction) ; celle-ci compare
  nos écritures à Stripe, objet par objet, sur une fenêtre (30 derniers jours par défaut, un an
  au plus) : montant reçu par chaque PaymentIntent (réservation, dépassement, pénalité payée en
  ligne) contre le montant de la vente ; remboursements Stripe réussis ou en cours contre le
  compte `refund` de la vente (`saleRefundWhere`) ; montant de chaque transfert contre
  `payouts.amount` (net viré) ; **périodes de pass** (lot T) : facture Stripe (`amount_paid`,
  `status`) contre `total_amount`, remboursements du PaymentIntent de la facture contre le
  grand-livre. Les écritures de contestation (`DISPUTE-…`) ne comptent pas comme remboursements.
  Écarts : `payment`, `refund`, `overstay_payment`, `overstay_refund`, `penalty_payment`,
  `pass_payment`, `pass_refund`, `transfer`, `missing` (objet introuvable ou illisible).
  **Lecture seule**, à la demande (bouton de la page Grand-livre), 200 objets par catégorie au
  plus (`truncated`). Sans clé Stripe : `mode: 'mock'`, rien à rapprocher.
- **Dépassement au check-out** (`overstay.ts`, P1-8) : rien pendant 15 min ; ensuite
  `heures = ceil((now−end)/1h)`, `montant = min(heures × hourly_rate, plafond)` avec
  `plafond = daily_rate` (réservation ≤ 24 h) ou `7 × daily_rate`. Jamais sur une période de
  pass. Écrit `overstay_hours` / `overstay_amount` / `overstay_status = pending` ; **jamais
  ajouté à `total_amount`**. Statut → `completed` et vélo rendu, payé ou non.
  Encaissement : PaymentIntent séparé, puis `settleOverstay` — claim `pending → paid` et
  `recordSale({ kind: 'overstay' })` dans la même transaction (commission liée par
  `overstay_reservation_id`, écritures `OVS-…`). La part hôte suit les versements ordinaires.
  Contrainte SQL `commissions_one_sale_check` : une commission porte `reservation_id` **ou**
  `overstay_reservation_id`. Réservations antérieures (`overstay_status` nul) : inchangées.
  **Relances** : `overstay_due_at` (check-out) ; `sendOverstayReminders` (tâche des rappels)
  envoie un rappel à J+3 puis un dernier rappel à J+10 (claim atomique sur
  `overstay_reminders`, email + push), puis s'arrête — aucun blocage de compte.
  **Remboursement** (admin) : `refundOverstay` — dans une seule transaction, sous les verrous
  réservation → lot → commission (Lot M), `clawbackOwnerShare` sur la commission du
  dépassement, `stripe.refunds.create` sur `overstay_payment_intent_id` (clé d'idempotence,
  `APP_REFUND_METADATA`), puis `recordRefund({ sale: 'overstay' })` : seul
  `overstay_status` change (`partially_refunded` / `refunded`), jamais `payment_status`.
  Les lignes `refund` d'un dépassement ont une référence `OVS-…` ; `saleRefundWhere(id, sale)`
  sépare les deux ventes (reçus, sommes déjà remboursées, webhook).
- **Annulation par l'hôte** (`POST /reservations/:id/owner-cancel`, motif obligatoire) :
  remboursement de tout ce qui reste acquis, commission comprise, par `recordRefund`
  (`cancellation: true`) après reprise de la part déjà versée ; `cancelled_by = owner`.
  Réservation impayée : annulée sans mouvement d'argent (paiement Stripe ouvert annulé d'abord).
- **Pénalité de l'hôte** (`penalties.ts`, table `host_penalties`) : quand l'hôte lui-même annule
  une réservation payée, `hostPenaltyAmount` = `min(plafond, max(minimum, taux × montant))`
  (réglages `host_cancel_penalty_*`), écrite dans la transaction de l'annulation (réponse
  `host_penalty`). Jamais prélevée ni déduite du remboursement : `runPayouts` la rattache au
  lot suivant (`attachPenalties`, plus anciennes d'abord) en laissant au moins 1 € à virer
  (`MIN_NET_PAYOUT`) ; si elle ne tient pas entière, seule une **part** y est rattachée
  (`host_penalties.offset_amount`, `payouts.penalty_amount` = somme des parts, `amount` = net
  viré). Au versement, `processPayout` appelle `settlePenaltyOffsets` : chaque part devient une
  ligne `host_penalty_offsets` (penalty, payout, montant ; ajout seul), la pénalité soldée passe
  `settled`, les autres sont détachées pour le lot suivant ; grand-livre `owner_payable −(net +
  parts)`, `owner_paid +net`, `host_penalty +parts`. Lot annulé ou réduit par un remboursement :
  parts détachées puis recalculées (`recomputePayout`). Remise admin : `waivePenalty` remet le
  reste dû, les parts déjà versées restent acquises (refusée une fois soldée ou pendant le
  virement). API : `recovered_amount`, `remaining_amount`, `offset_amount`, `offsets[]`.
- **Non-présentation** (`POST /reservations/:id/no-show`, note obligatoire) : après le délai
  de grâce (2 h, ou 24 h au-delà de 24 h réservées), frais `noShowFee` retenus — ≤ 24 h :
  `max(1 h, 50 %, 5 €)` ; au-delà : `max(1 jour, 25 %)` plafonné à 7 jours ; jamais plus que
  le montant payé — et solde remboursé. La commission ne porte que sur les frais retenus.
  Refusée pour une période de pass. `cancellation_reason = no_show`, `no_show_at`.
  **Photo facultative** (Décision 2) : multipart `photo` + `attestation=true`, ré-encodée
  (`reencodeEvidence`, sans métadonnées), rangée par `putEvidence` (`EVIDENCE_DIR`, refusé sous
  `UPLOAD_DIR` ; driver s3 : `EVIDENCE_S3_BUCKET`, privé et distinct de `S3_BUCKET`) avant le
  remboursement (supprimée si celui-ci échoue). Sans photo, `noShowFee(..., { photo: false })`
  plafonne au tarif horaire (≤ 24 h) ou journalier. Colonnes `no_show_photo_key` (jamais
  exposée) et `no_show_photo_at` ; API : `no_show_photo` (booléen), `no_show_photo_at`.
  Purge : `purgeNoShowPhotos` (`retention.ts`, tâche quotidienne et `POST /admin/retention/run`,
  `no_show_photos_deleted`) 30 jours après le constat, ou 30 jours après la clôture du dernier
  litige de la réservation.
  Exige deux tentatives de contact tracées depuis l'heure de début (`no_show_contacts`,
  `countContactAttempts`, `server/src/noShow.ts` ; compte exposé en `no_show_contacts` sur la
  réservation). **Place relouée** (`creditNoShowRelets`, après chaque paiement de réservation,
  à la tâche des rappels et par `POST /admin/reminders/run`) : une réservation payée du même
  site, créée après le constat et chevauchant le reste du créneau, alors que l'occupation
  maximale (`peakPaidOccupancy`, réservations payées + blocages) atteint `available_capacity`,
  ouvre une ligne `no_show_relets` (unique par réservation qui reloue) : crédit = son montant ×
  chevauchement / sa durée, plafonné à ce qui reste acquis. Non-présentation prise
  (`reservations.relet_claimed_at`) le temps du traitement ; remboursement Stripe (clé
  `no_show_relet_<id>`, `APP_REFUND_METADATA`) puis `recordRefund(..., fromCancellationFee)` :
  la part plateforme reprise sort de `cancellation_fee`. Audit `reservation.no_show_relet`,
  email au cycliste.
- **Disponibilité / anti-surbooking** (`availability.ts`) : une réservation occupe une
  place tant qu'elle est `pending`/`confirmed`/`in_progress`. `disponible =
  available_capacity − réservations chevauchant [start, end) − places bloquées`. La
  création de réservation refuse (`409`) si `disponible ≤ 0`, dans une transaction
  **sérialisable** pour éviter deux réservations concurrentes sur la dernière place.
- **Temps réel** (`events.ts`) : un `EventEmitter` en mémoire notifie les abonnés SSE
  à chaque changement (réservation, annulation, check-out, capacité, blocage). Deux
  canaux : par conciergerie (`/concierges/:id/availability/stream`, utilisé par
  `ConciergeDetail`) et **global** (`/concierges/availability/stream`, chaque event
  portant le `concierge_id` concerné). Le filtre de recherche (`useAvailabilities`)
  s'abonne au canal global via **une seule** connexion pour rafraîchir la dispo de toute
  la liste — ouvrir un flux par conciergerie saturerait la limite de connexions par hôte
  du navigateur.
- **Approbations (2ᵉ topic)** — le même bus porte les changements d'**approbation de
  conciergerie** (`emitApprovalChanged`/`onApprovalChanged`, émis à la création, à
  l'approbation et au rejet dans `concierges.ts`). Le flux `GET /concierges/approvals/stream`
  **filtre côté serveur** : un admin reçoit tout, un owner uniquement ses conciergeries.
  `EventSource` ne pouvant pas poser d'en-tête `Authorization`, l'auth passe par un **ticket
  éphémère à usage unique** : le client appelle d'abord `POST /concierges/approvals/ticket`
  (authentifié) pour obtenir un ticket, puis ouvre le flux avec `?ticket=…` (`streamTickets.ts`
  — TTL `STREAM_TICKET_TTL_MS`, mémoire ou Redis en multi-instances). Le JWT réel n'apparaît
  ainsi jamais dans une URL/log. Front : `useApprovalStream` rafraîchit la file admin
  (`AdminConcierges`) et les badges de statut owner (`OwnerConcierges`) en direct.
- **Multi-instances (Redis pub/sub)** — sans `REDIS_URL`, le bus est un simple
  `EventEmitter` en mémoire (une seule instance). Avec `REDIS_URL`, `emitAvailabilityChanged`
  émet **toujours** localement (livraison immédiate, indépendante de l'état de Redis) **et**
  publie le changement sur un canal Redis (`REDIS_AVAILABILITY_CHANNEL`). Chaque instance a
  un abonné Redis qui ré-émet sur son bus local les messages **des autres** instances — les
  messages qu'elle a elle-même publiés sont ignorés (étiquetés d'un identifiant d'instance),
  d'où une livraison locale **exactement une fois**. Un changement sur n'importe quelle
  réplica atteint ainsi les clients SSE connectés à **toutes** les répliques. Les clients
  Redis (`ioredis`, un pour `SUBSCRIBE`, un pour `PUBLISH`) sont chargés à la demande
  (import dynamique) et fermés proprement à l'arrêt. **Lot R** : `closeUserStreams` (suspension,
  changement de rôle ou de mot de passe, sessions révoquées) publie aussi un ordre `close_user`
  sur ce canal ; chaque instance ferme aussitôt les flux du compte (la revérification périodique
  des flux, `SSE_ACCOUNT_CHECK_MS`, reste le filet si Redis est coupé).

## 9. Variables d'environnement

### Backend (`server/.env`, voir `.env.example`)
`DATABASE_URL, JWT_ACCESS_SECRET, JWT_REFRESH_SECRET, JWT_ACCESS_TTL, JWT_REFRESH_TTL,
PORT, CORS_ORIGIN, ADMIN_SIGNUP_CODE, DEFAULT_COMMISSION_RATE` (+ seed :
`SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD`).

Démarrage (lot R) : le serveur **compilé** n'accepte que `NODE_ENV=production` —
`development`/`test` exigent `ALLOW_NON_PRODUCTION=true` (essai local du build) ; un `.env`
recopié de `.env.example` ne coupe donc plus les garde-fous en silence. En production, avec
`ADMIN_SIGNUP_ENABLED=true`, `ADMIN_SIGNUP_CODE` doit faire 32 caractères au moins
(`assertProductionAdminSignup`). Le stockage des preuves (`EVIDENCE_DIR` hors de `UPLOAD_DIR`,
ou `EVIDENCE_S3_BUCKET` distinct de `S3_BUCKET` avec le driver s3) est vérifié au démarrage
(`assertEvidenceStorage`). `RUN_SCHEDULERS` (défaut `true`) : `false` coupe les tâches
périodiques sur l'instance. Sauvegarde et restauration : `scripts/backup-db.sh`,
`scripts/restore-db.sh` (`DEPLOIEMENT.md` § 2.11).

Rate limiting : `RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_MAX` (global), `AUTH_RATE_LIMIT_MAX`
(essais de secret seulement : `AUTH_LIMITED_PATHS` — signup, login, forgot/reset-password,
verify-email, resend-verification, change-password, mfa/* ; jamais refresh, logout, me — lot V)
— désactivé sous `NODE_ENV=test`. `/api/health` et `/api/ready` sont montées **avant** le
limiteur (lot V). Redis injoignable : clients en échec rapide (`REDIS_COMMAND_TIMEOUT_MS`, déf.
1000 ; une seule nouvelle tentative), limiteur en `passOnStoreError` (laisse passer), rejet du
chargement des scripts Lua pris en charge — l'API répond, le serveur ne s'arrête pas. Avec `REDIS_URL`, les compteurs sont stockés dans
Redis (`rate-limit-redis`) donc le plafond par IP tient sur toute la flotte ; sans Redis,
chaque instance compte en mémoire (limite effective = max × nombre d'instances). `TRUST_PROXY`
(déf. 1) fixe le nombre de sauts de proxy inverse à qui faire confiance pour l'IP client
(`X-Forwarded-For`) — une valeur trop permissive laisse usurper l'IP et contourner le
rate-limit. Métriques : `METRICS_TOKEN` (Bearer requis s'il est défini ; vide = `/metrics` ouvert hors production, **fermé (404) en production** — lot B ; en production, 32 caractères au moins et pas de valeur d'exemple, sinon démarrage refusé — lot AJ, `assertProductionMetricsToken`).

Formats vérifiés au démarrage, tous environnements (lot AJ, `assertConfigFormats`) :
`JWT_ACCESS_TTL`/`JWT_REFRESH_TTL` en `<nombre><s|m|h|d>` (forme que lit aussi le cookie de
rafraîchissement ; l'accès doit être plus court que la session), `REFRESH_COOKIE_SAMESITE` parmi
`lax|strict|none`, `STORAGE_DRIVER` parmi `local|s3`.

Verrouillage de compte : `AUTH_MAX_FAILED_ATTEMPTS` (déf. 5), `AUTH_LOCK_DURATION_MS`
(déf. 15 min). Réinitialisation de mot de passe : `PASSWORD_RESET_TTL_MS` (déf. 1 h ; le
lien pointe vers `APP_URL/reset-password`). Vérification d'email :
`EMAIL_VERIFICATION_TTL_MS` (déf. 24 h ; le lien pointe vers `APP_URL/verify-email`).
`EMAIL_RESEND_COOLDOWN_MS` (déf. 60 s) impose un délai minimal entre deux emails de
réinitialisation / vérification pour un même compte (anti-flooding de boîte mail).

Stripe (optionnel en dev/test — laisser `STRIPE_SECRET_KEY` vide active le mode mock) :
`STRIPE_SECRET_KEY, STRIPE_PUBLISHABLE_KEY, STRIPE_WEBHOOK_SECRET, STRIPE_CURRENCY`.
**En production, `STRIPE_SECRET_KEY` est obligatoire** : sans elle (et sans
`ALLOW_MOCK_PAYMENTS=true` explicite), le serveur refuse de démarrer — sinon les
réservations seraient confirmées sans encaissement alors que commissions et versements
seraient enregistrés. `ALLOW_MOCK_PAYMENTS` est réservé aux démos/staging assumés.
Avec une clé, **`STRIPE_WEBHOOK_SECRET` est obligatoire en production** (préfixe `whsec_`) :
sans lui, le webhook répondrait 200 sans rien traiter.
`STRIPE_CONNECT_WEBHOOK_SECRET` (facultatif, `whsec_…`) : secret du second endpoint, « comptes
connectés », qui reçoit `account.updated` ; le webhook accepte l'un ou l'autre secret et, d'un
compte connecté, ne traite que cet événement. `ACCESS_SECRET` est obligatoire en production (lot L).
`APP_URL` (défaut `CORS_ORIGIN`) sert aux liens de retour de l'onboarding Stripe Connect
(versements propriétaires).

Prospects employeurs : `LEADS_NOTIFY_EMAIL` (boîte alertée à chaque demande ; vide = aucune
alerte, les prospects restent dans `/admin/leads`).

Email (optionnel — sans `RESEND_API_KEY`, les emails sont journalisés au lieu d'être
envoyés) : `RESEND_API_KEY, EMAIL_FROM`. Emails transactionnels (best-effort, via
`email.ts` ; Resend en prod, journalisés en dev, capturés en test) : confirmation de
paiement + reçu PDF, réinitialisation de mot de passe, résolution de litige, **alerte
propriétaire à chaque nouvelle réservation**, et **rappel de réservation à venir** au
cycliste (voir `reminders.ts`). Les emails **non critiques** (reçu de paiement, rappel,
alerte owner) respectent les **préférences de notification** de l'utilisateur
(`notifications.ts`, table `notification_preferences`, **canal `email`**) ; les emails de
**sécurité** (vérification, réinitialisation de mot de passe) ne sont jamais filtrés. Les
préférences sont **par canal** : email et push se règlent indépendamment par type
(`isNotificationEnabled(userId, type, channel)`, `GET`/`PATCH /profiles/me/push-notifications`
pour le canal push).

**Notifications push (Web Push / VAPID)** — trois événements déclenchent une **notification
push** (`push.ts`, `web-push`), en plus de l'email et en respectant la préférence push du
type : le **rappel de réservation** au cycliste (`reservation_reminder`, ouvre
`/reservations`), l'**alerte owner sur nouvelle réservation** (`new_reservation`, ouvre
`/owner`) et la **confirmation de paiement** au cycliste (`payment_receipt`, ouvre
`/reservations`, au règlement dans `settleReservation`). Opt-in : sans
`VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`, l'envoi est un no-op
(capturé en test). Les abonnements (`push_subscriptions`, un par appareil) sont créés
depuis le profil via `PushManager.subscribe` (clé publique servie par `/push/public-key`) ;
le **service worker** (`public/push-listener.js`, importé dans le SW Workbox) affiche la
notification et ouvre la page utile au clic. Les endpoints signalés disparus (404/410)
sont supprimés à l'envoi.

Uploads : `UPLOAD_MAX_BYTES` (taille max par image, déf. 5 Mo) et `STORAGE_DRIVER`
(`local` par défaut, ou `s3`). Driver `local` : `UPLOAD_DIR` (dossier de stockage/serve,
déf. `server/uploads` ; monter un volume persistant en prod). Driver `s3` : `S3_BUCKET`,
`S3_PUBLIC_URL` (requis), `S3_REGION`, `S3_ENDPOINT` + `S3_FORCE_PATH_STYLE` (MinIO),
`S3_ACCESS_KEY_ID`/`S3_SECRET_ACCESS_KEY` (sinon chaîne de credentials AWS standard).

Reversements automatiques : `PAYOUT_INTERVAL_MS` (> 0 active le scheduler in-process qui
regroupe périodiquement les commissions dues ; 0/absent = désactivé, génération manuelle
via `/payouts/run` ou cron externe `POST /jobs/payouts`, lot V) et `PAYOUT_AUTO_PROCESS` (déf. `true` : verse aussi les
lots créés par le scheduler).

Rappels de réservation : `REMINDER_INTERVAL_MS` (déf. 3600000 = 1 h depuis le lot E ; le même
passage relance les dépassements, recouvre les pénalités, prescrit et crédite les places relouées ;
0 = désactivé, envoi manuel via `/admin/reminders/run` ou cron externe ; premier passage peu
après le démarrage, cf. `scheduleJob`) et `REMINDER_LEAD_HOURS` (déf. 24 : délai avant le début où le rappel est
envoyé). Le rappel est envoyé une seule fois (`reservation.reminder_sent_at`).

Réservations en attente (P1-11) : `PENDING_RESERVATION_TTL_MINUTES` (déf. 30 ; 0 = pas
d'expiration) est le délai de paiement d'une réservation `pending` ; au-delà elle passe
`cancelled` et sa place est libérée (`reservationExpiry.ts`). L'échéance se déduit de
`created_at` (pas de colonne) et voyage en `expires_at` dans la réservation sérialisée.
`PENDING_EXPIRY_INTERVAL_MS` (déf. 60000 ; 0 coupe le planificateur intégré) règle la
fréquence du passage ; un délai à 0 n'arrête que l'expiration des réservations, la clôture des
demandes de pass jamais payées continue (lot V). Un PaymentIntent ouvert est annulé avant la réservation ; s'il est
`succeeded` ou `processing`, ou si Stripe ne répond pas, la réservation est laissée telle
quelle.

Conservation (`retention.ts`) : `RETENTION_INTERVAL_MS` (déf. 86400000 ; 0 coupe le
planificateur intégré, passage manuel par `POST /admin/retention/run`) règle la purge. Elle
supprime toujours les jetons (refresh, réinitialisation, vérification d'email) expirés depuis
30 jours. Durées fixées par la décision D5 (lot AK), 0 pour couper : `ACCESS_ENTRY_RETENTION_DAYS`
(passages sur les sites, déf. 90, plancher 8 jours), `AUDIT_PERSONAL_DATA_RETENTION_DAYS` (IP et
email retirés du journal d'audit, la ligne reste ; déf. 365) et `INACTIVE_ACCOUNT_RETENTION_DAYS`
(déf. 1095, 0 ou au moins 365, sinon démarrage refusé — `assertInactiveAccountRetention`). Comptes
inactifs (`inactivity.ts`) : `users.last_active_at` est noté à la connexion, à l'inscription et au
rafraîchissement de session (`markActive`, une écriture par heure au plus) ; 30 jours avant la
durée, un email avertit (`inactivity_notice_at`, posé seulement si l'email est parti) ; toute
activité retire l'avertissement ; après la durée et 30 jours d'avertissement, le compte est
effacé par `anonymizeUser` (mêmes refus que `DELETE /profiles/me` ; une pénalité d'hôte due garde
le compte), tracé `user.inactive_erase` sans acteur. Jamais un admin. Résultat du passage :
`inactive_accounts_notified|erased|kept`.
Conformité des hôtes (lot AL, D1/D3) : `HOST_COMPLIANCE_REQUIRED` (vide = `true` en production,
`false` ailleurs ; `false` en production ⇒ démarrage refusé, `assertProductionHostCompliance`, et élément
`host_compliance` de la liste « prêt pour la mise en ligne »). Activé, `POST /concierges/:id/approve` répond
409 tant que l'hôte n'a ni statut complet (`host-info`) ni attestation d'assurance acceptée en cours de
validité (`assertHostCompliant`, `hostCompliance.ts`). Purge annuelle des signalements tranchés : texte et
adresse vidés 365 jours après la décision (`reports_purged`).
L'identité légale des hôtes effacés (`erased_account_archives`) suit des durées fixées par la
loi, posées sur chaque ligne à l'effacement : téléphone et compte Stripe retirés après 6 mois,
ligne supprimée après 10 ans.

Notifications push (optionnel) : `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (vides = push
désactivé), `VAPID_SUBJECT` (contact `mailto:`/`https:`). Générer la paire une fois avec
`npx web-push generate-vapid-keys`.

Temps réel multi-instances (optionnel) : `REDIS_URL` (vide = bus SSE en mémoire, mono-instance ;
défini = pub/sub Redis partagé entre répliques) et `REDIS_AVAILABILITY_CHANNEL`
(déf. `bikeconciergerie:availability`, identique sur toutes les répliques).

Observabilité : `LOG_LEVEL` (déf. `info`) et `LOG_FORMAT` (`json`/`pretty` ; déf. `json` en
prod, `pretty` sinon) pour les logs structurés. Traçage distribué (optionnel) :
`OTEL_EXPORTER_OTLP_ENDPOINT` (vide = désactivé ; sinon URL d'un collecteur OTLP/HTTP),
`OTEL_SERVICE_NAME`, `OTEL_SERVICE_VERSION`.

### Frontend (`.env`)
`VITE_API_URL` (défaut `http://localhost:4000/api`). La clé publique Stripe est
fournie par l'API (`/intent`), pas besoin de variable côté front.

## 10. Installation & exécution

Voir `README.md` (racine) et `server/README.md`. En résumé : lancer PostgreSQL,
`prisma migrate deploy` (ou `migrate dev`) + `seed`, `npm run dev` dans `server/`, puis `npm run dev` à la racine.

## 11. Déploiement (indications)

- Servir le front statique (`npm run build` → `dist/`) derrière un CDN / hébergeur statique.
- Déployer l'API (Node) avec une base PostgreSQL managée ; `prisma migrate deploy`.
- Définir `CORS_ORIGIN` sur l'origine du front, des secrets JWT forts, `ADMIN_SIGNUP_CODE`.
- Migrations versionnées (`server/prisma/migrations/`) : `prisma migrate deploy` en prod/CI.

## 12. Sécurité

- Rôle jamais issu du client ; `admin` protégé par code serveur.
- Montants et commissions calculés serveur.
- Profils non lisibles publiquement.
- Bcrypt + JWT courts + refresh ; secrets hors dépôt.
- **Politique de mot de passe** (≥ 8 car., minuscule + majuscule + chiffre), appliquée
  à l'inscription et au changement.
- **Verrouillage de compte** après N échecs (`423`) — complète le rate-limit par IP.
- **Rotation des refresh tokens** (usage unique, persistés/révocables ; réutilisation ⇒
  révocation de toute la famille). Changement de mot de passe et déconnexion révoquent
  les sessions.
- **Réinitialisation par email** (« mot de passe oublié ») : jeton à usage unique haché,
  réponse anti-énumération (toujours `200`), révocation des sessions au reset.
- **Journal d'audit** (`audit_logs`, append-only) : trace l'acteur, la cible, les
  métadonnées et l'IP de chaque action sensible (approbation/rejet de conciergerie,
  changement de rôle, résolution/rejet de litige, opérations de reversement) **et de chaque
  événement d'authentification** (connexion réussie/échouée, verrouillage de compte,
  déconnexion, changement/réinitialisation de mot de passe, activation/désactivation 2FA) —
  non-répudiation (R). Consultable et filtrable par un admin via `GET /admin/audit-logs`.
- **Double authentification (TOTP)** opt-in avec codes de secours à usage unique ; le
  `login` exige un second facteur quand elle est activée.

## 13. Durcissement infrastructure (app)

- **En-têtes de sécurité** : `helmet` (HSTS, `X-Content-Type-Options`, `X-Frame-Options`,
  etc.) ; `Cross-Origin-Resource-Policy: cross-origin` pour laisser le front charger les
  images `/uploads`. `trust proxy` **configurable** via `TRUST_PROXY` (déf. 1 saut) — fixe
  l'IP client de confiance issue de `X-Forwarded-*` sur laquelle repose le rate-limit.
- **Content-Security-Policy** (front, `<meta>` dans `index.html`) : `default-src 'self'`,
  `script-src 'self'` (+ Stripe) — **bloque l'exécution de script injecté/inline** (vecteur
  XSS principal) — `object-src 'none'`, `base-uri 'self'` ; `connect-src` n'autorise que
  l'**origine** de `VITE_API_URL` (injectée au build par `vite.config.ts`, `%CSP_API_ORIGIN%`),
  Mapbox et Stripe ; `http://localhost:4000` n'est autorisé que par le serveur de dev (lot B).
- **Session anti-XSS** : refresh token en **cookie `httpOnly`** (jamais en `localStorage`,
  ni dans un corps JSON) ; seul l'access token court reste accessible au JS (voir §5).
- **Paiement réel en production** : le démarrage est refusé sans clé Stripe
  (`assertProductionPayments`) — pas de mock silencieux qui confirmerait des
  réservations gratuites. Une réservation annulée ou remboursée ne peut plus être payée.
- **Auth SSE sans JWT dans l'URL** : le flux d'approbations s'authentifie via un **ticket
  éphémère à usage unique** (`POST /concierges/approvals/ticket` → `?ticket=…`) plutôt qu'un
  access token en query — évite la divulgation du JWT via logs, historique et `Referer`
  (`streamTickets.ts`).
- **Plafond de connexions SSE** (`sse.ts`) : borne le nombre de flux ouverts simultanément —
  `SSE_MAX_CONNECTIONS_PER_CLIENT` (déf. 5) par utilisateur pour le flux d'approbations,
  `SSE_MAX_CONNECTIONS_PER_IP` (déf. 50, lot V) par IP pour les flux de disponibilité publics
  (une IP partagée porte des dizaines de cyclistes). Au-delà, `429`. Empêche un
  client d'ouvrir des milliers de connexions longue durée et d'épuiser sockets/mémoire (D).
- **Secrets JWT** : en production, l'app **refuse de démarrer** si `JWT_ACCESS_SECRET`/
  `JWT_REFRESH_SECRET` sont courts (<32), de type placeholder, ou identiques
  (`assertProductionSecrets`, `env.ts`) — anti-forge de tokens.
- **Inscription admin** : l'auto-inscription `admin` est **désactivée en production** par
  défaut (provisionner les admins hors-bande, ex. via le seed) ; opt-in par
  `ADMIN_SIGNUP_ENABLED=true`, et le **code secret** (`ADMIN_SIGNUP_CODE`) reste requis
  quand elle est activée. Le rôle n'est jamais dérivé de données client.
- **Images ré-encodées** : chaque image uploadée est décodée puis **ré-encodée** côté serveur
  (`images.ts`, `sharp`) avant stockage — rejette les non-images/polyglotes, supprime les
  métadonnées (EXIF/GPS) et refuse les SVG (vecteur XSS). Le format stocké est celui détecté
  dans les octets, jamais le MIME déclaré par le client (T — tampering).
- **CSV anti-injection de formule** (`csv.ts`) : une cellule commençant par `= + - @` (ou une
  tabulation) est préfixée d'une apostrophe pour ne pas s'exécuter dans Excel ; les montants
  négatifs (`-12.50`) restent intacts. Tous les exports passent par `toCsv`.
- **Emails anti-injection** : toute donnée utilisateur (noms, nom de conciergerie)
  interpolée dans le HTML des emails est **échappée** (`escapeHtml`, `email.ts`) — empêche
  l'injection HTML / le phishing via ces champs.
- **Anti-flooding de boîte mail** : `forgot-password` et `resend-verification` respectent un
  délai minimal (`EMAIL_RESEND_COOLDOWN_MS`, déf. 60 s) entre deux envois pour un même
  compte — au-delà, la requête ne génère pas de nouvel email (les endpoints renvoient
  toujours une réponse générique, sans révéler le throttling).
- **Rate limiting** (`express-rate-limit`, par IP) : un plafond global sur `/api` (sondes de
  santé exclues) et un plafond plus strict sur les essais de secret de `/api/auth` (login,
  signup, réinitialisation, 2FA… ; ni refresh ni logout — lot V). Configurable
  (`RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_MAX`, `AUTH_RATE_LIMIT_MAX`) ; désactivé sous
  `NODE_ENV=test`. **Distribué via Redis** (`rate-limit-redis`) quand `REDIS_URL` est défini,
  sinon compteurs en mémoire par instance. Le webhook Stripe est exclu du rate limiting.
- **Traçabilité** : middleware `requestContext` — `x-request-id` (entrant ou généré,
  renvoyé au client) + un **log** par requête (méthode, chemin, statut, durée) via le
  logger structuré ci-dessous.
- **Logs structurés** (`logger.ts`) : un objet **JSON par ligne** (`level`, `msg`, `time`
  + champs), écrit sur stdout/stderr pour être ingéré par un agrégateur (Loki, ELK,
  Datadog). Format `json` en production, `pretty` sinon (`LOG_FORMAT`), niveau via
  `LOG_LEVEL` ; silencieux sous `NODE_ENV=test`. Quand le traçage est actif, chaque ligne
  porte `trace_id`/`span_id` (corrélation logs ↔ traces).
- **Traçage distribué (OpenTelemetry)** (`tracing.ts`, **opt-in**) : sans
  `OTEL_EXPORTER_OTLP_ENDPOINT`, no-op (dev/test/single-node inchangés). Défini, le SDK
  Node auto-instrumente **HTTP** et **Express** et exporte les spans en **OTLP/HTTP** vers
  un collecteur ; le contexte se propage entre services via l'en-tête `traceparent` (W3C).
  Les sondes `/api/health`, `/api/ready` et `/metrics` sont exclues du traçage. **Lot X** : la
  valeur des paramètres d'URL de `REDACTED_QUERY_PARAMS` (`token`, `ticket`, `code`, signatures)
  est masquée dans `url.query` — flux iCal et ticket SSE ne partent plus en clair vers le collecteur. Démarré
  **avant** l'import de l'app (dans `index.ts`) pour instrumenter les modules au chargement ;
  SDK importé dynamiquement (jamais chargé sans endpoint) et arrêté proprement à l'extinction.
- **Santé** : `GET /api/health` (liveness : `status`, `uptime`, `timestamp`) et
  `GET /api/ready` (readiness : `SELECT 1`, `503` si la base est indisponible).
- **Métriques Prometheus** : `GET /metrics` (`metrics.ts`, `prom-client`) — compteur
  `http_requests_total` et histogramme `http_request_duration_seconds` labellisés par
  méthode / route (**pattern** `/api/…/:id`, pas l'URL brute) / statut, plus les métriques
  process par défaut (CPU, mémoire, GC, event-loop lag). Optionnellement protégé par
  `METRICS_TOKEN` (en-tête Bearer seulement, lot AA) ; hors `/api` (ni CORS ni rate limiter).
- **Arrêt gracieux** : `SIGTERM`/`SIGINT` → arrêt du serveur HTTP, `prisma.$disconnect`,
  puis sortie (timeout de secours 10 s).
- **Code-splitting front** : pages de routes en `React.lazy` (chunks par route ; recharts
  isolé dans les pages admin) et **carte Mapbox chargée en différé** (`React.lazy`), la
  dépendance la plus lourde ne pesant plus sur le premier rendu.
- **PWA installable** (`vite-plugin-pwa` / Workbox, config dans `vite.config.ts`) : un
  **web app manifest** (`/manifest.webmanifest` — nom, `theme_color` vert de marque,
  `display: standalone`, icônes `192`/`512`/**maskable** + `apple-touch-icon`) rend l'app
  **installable** sur mobile et desktop. Un **service worker** (`registerType: autoUpdate`)
  précache le *shell* applicatif (JS/CSS/HTML/icônes), sert `index.html` en repli pour les
  **liens profonds SPA hors-ligne** (denylist `/api`, `/uploads`), et met en cache les
  **images** en *stale-while-revalidate*. L'API et le flux **SSE** vivent sur une autre
  origine et **ne sont jamais interceptés** : les données authentifiées sont toujours
  récupérées en direct. Le SW n'est généré **qu'en build de prod** (`vite dev` non impacté) ;
  les tests e2e Playwright, qui tournent sur `vite preview`, restent verts avec le SW actif.
- **Invite d'installation personnalisée** (`src/hooks/usePwaInstall.tsx`,
  `src/components/InstallAppPrompt.tsx`, montée globalement dans `App.tsx`) : une bannière
  discrète « Installer l'app ». Sur **Chromium** (Android/desktop) elle capture l'événement
  `beforeinstallprompt` et déclenche le **prompt natif** à la demande ; sur **iOS Safari**
  (pas d'événement) elle ouvre une **boîte d'instructions** (Partager → « Sur l'écran
  d'accueil »). Masquée si l'app est déjà installée (`display-mode: standalone` /
  `navigator.standalone`), après une installation réussie (`appinstalled`), ou si
  l'utilisateur la referme (mémorisé en `localStorage`).
- **App shortcuts** (manifest `shortcuts`, `vite.config.ts`) : raccourcis au menu
  long-press (mobile) / clic-droit (desktop) de l'icône installée — **« Mes réservations »**
  (`/reservations`) et **« Rechercher »** (`/`), chacun avec une icône dédiée 96×96
  (`public/shortcut-*.png`).
