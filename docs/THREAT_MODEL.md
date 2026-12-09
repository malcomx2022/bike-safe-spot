# Modèle de menace — BikeConciergerie (STRIDE)

> Document versionné. Analyse de sécurité de l'application selon le modèle **STRIDE**
> (Spoofing, Tampering, Repudiation, Information disclosure, Denial of service, Elevation
> of privilege). À maintenir à jour à chaque évolution de l'architecture ou de la surface
> d'attaque.

- **Périmètre** : frontend React/Vite (racine) + API Express/Prisma/PostgreSQL (`server/`),
  stack auto-hébergée (plus de Supabase). Rôles : `cyclist`, `owner`, `admin`.
- **Statut** : toutes les recommandations P0/P1/P2 issues de cette analyse ont été traitées
  (voir la colonne « Remédiation »). Les PRs sont indiquées à titre de traçabilité.

## 1. Actifs à protéger

- Comptes et sessions (identifiants bcrypt, JWT d'accès/refresh, secrets TOTP/MFA).
- Données personnelles des profils (email, nom) — non lisibles publiquement.
- Intégrité financière : prix de réservation, commissions, reversements owner.
- Rôle/autorisation (`cyclist`/`owner`/`admin`).
- Fichiers uploadés (photos de conciergerie) servis publiquement.
- Journal d'audit (intégrité de la preuve).

## 2. Frontières de confiance

1. **Navigateur ↔ API** : tout ce qui vient du client est hostile jusqu'à validation
   (`zod` des deux côtés). Le rôle, les montants et les commissions ne proviennent **jamais**
   du client.
2. **API ↔ PostgreSQL** : accès via Prisma (requêtes paramétrées, pas de SQL brut concaténé).
3. **API ↔ services externes** : Stripe (paiements/Connect), Resend (emails), Web Push (VAPID),
   S3/MinIO (stockage), Redis (SSE + rate-limit + tickets), OTLP (traces).
4. **Reverse proxy ↔ API** : l'IP client (`X-Forwarded-For`) n'est fiable que selon
   `TRUST_PROXY`.

## 3. Analyse STRIDE

Légende remédiation : ✅ traité · 🟢 mitigation préexistante conservée.

### S — Spoofing (usurpation d'identité)

| # | Vecteur | Mitigation | Remédiation |
|---|---------|-----------|-------------|
| S1 | Vol du refresh token via XSS (stocké en `localStorage`) → usurpation de session longue durée | Refresh token déplacé en **cookie `httpOnly`** (invisible au JS), rotatif + révocation ; seul l'access token court reste en `localStorage`. **CSP** ajoutée (`script-src 'self'`) pour bloquer le script injecté. | ✅ PR #43 |
| S2 | Forge de JWT si secret faible/deviné | Secrets requis ; en prod l'app **refuse de démarrer** si `JWT_*_SECRET` sont courts (<32), placeholders ou identiques (`assertProductionSecrets`). | ✅ (renforcé avec P0) |
| S— | Vol d'identifiants par force brute | bcrypt + **verrouillage de compte** (N échecs → `423`) + rate-limit auth. | 🟢 |
| S— | Contournement du mot de passe | **MFA TOTP** opt-in avec codes de secours à usage unique ; activable seulement sur une adresse vérifiée (lot S). | 🟢 |
| S— | Prise de compte préalable : inscription avec l'adresse d'un tiers, puis vérification de l'adresse par la titulaire qui clique sur le lien reçu | Le lien ne vérifie que le compte **connecté** qu'il vise (Lot X) ; un compte jamais vérifié repris par « mot de passe oublié » perd 2FA, sessions, push et compte de versement (lots S, W). | ✅ Lot X |
| S— | Course sur le refresh (deux rotations du même cookie) | Rotation conditionnelle en transaction ; le perdant révoque la famille ; un seul rafraîchissement à la fois côté front (lot S). | 🟢 |

### T — Tampering (altération)

| # | Vecteur | Mitigation | Remédiation |
|---|---------|-----------|-------------|
| T1 | Injection HTML/script via un nom d'utilisateur interpolé dans le HTML des emails (phishing, exfiltration) | **Échappement HTML** (`escapeHtml`) de tous les champs contrôlés par l'utilisateur (noms client/owner/cycliste/conciergerie) dans les 5 gabarits d'email. | ✅ PR #44 |
| T4 | Upload d'un fichier polyglotte (image + HTML/JS), métadonnées EXIF/GPS, ou SVG porteur de script — stockés tels quels et servis publiquement | Chaque image est **décodée puis ré-encodée** côté serveur (`sharp`, `images.ts`) : rejette les non-images, supprime les métadonnées, refuse les SVG, fait confiance au format réel (pas au MIME déclaré), borne les dimensions. | ✅ PR #49 |
| T— | Falsification du prix/montant par le client | Prix et commissions **calculés côté serveur** ; le client n'envoie jamais de montant. | 🟢 |
| T— | Injection SQL | Prisma (requêtes paramétrées). | 🟢 |

### R — Repudiation (répudiation)

| # | Vecteur | Mitigation | Remédiation |
|---|---------|-----------|-------------|
| R1 | Impossible de prouver a posteriori qui s'est connecté / a modifié ses identifiants (les événements d'auth n'étaient pas tracés) | **Journal d'audit étendu aux événements d'authentification** (`target_type=auth`) : `signup`, `login`, `login_failed` (avec raison), `account_locked`, `logout`, `password_change`, `password_reset_requested/completed`, `mfa_enabled/disabled` — acteur, IP, métadonnées. Consultable via `GET /admin/audit-logs`. | ✅ PR #47 |
| R— | Actions admin/owner sensibles non tracées | Journal d'audit **append-only** préexistant (approbations, rôles, litiges, reversements, conciergeries, capacité, blocages). | 🟢 |

### I — Information disclosure (fuite d'information)

| # | Vecteur | Mitigation | Remédiation |
|---|---------|-----------|-------------|
| I1 | Access token JWT complet passé en **query string** de l'URL SSE → fuite via logs serveur/proxy, historique navigateur, `Referer` | Remplacé par un **ticket éphémère à usage unique** : `POST /concierges/approvals/ticket` (authentifié) → `?ticket=…`. TTL court (`STREAM_TICKET_TTL_MS`), stocké en mémoire ou Redis. Le JWT n'apparaît plus dans une URL. | ✅ PR #46 |
| I— | Énumération de comptes via `forgot-password` | Réponse générique constante (toujours `200`), envoi de l'email sans l'attendre (lot S). | 🟢 |
| I— | Énumération par la connexion (verrouillage, temps de réponse) | Adresse inconnue verrouillée au même seuil qu'un compte (`423`), bcrypt factice pour une adresse inconnue (lot S) ; compteur sans fenêtre de temps, comme celui d'un compte — une attaque lente ne les distingue plus (lot W). | 🟢 |
| I— | Énumération par l'inscription (`409` sur une adresse prise) | **Risque assumé** (décision du 2026-12-07) : un message générique dégraderait l'inscription (pas de connexion immédiate) ; atténué par le rate-limit d'authentification. | 🟡 assumé |
| I— | Notifications push reçues après la perte de contrôle du compte (lieu et heure de dépôt des vélos) | Abonnements supprimés avec les sessions (changement/réinitialisation du mot de passe, suspension, réutilisation d'un jeton) et à la déconnexion de l'appareil (lot W). | 🟢 |
| I— | Coordonnées de facturation d'une organisation lues par tout membre | SIRET, TVA, email de facturation servis aux seuls rôles owner et billing (lot W). | 🟢 |
| S— | Prise de compte préalable (inscription avec l'email d'un tiers, compte de versement de l'intrus) | La réinitialisation qui prouve l'adresse retire la 2FA (lot S) et le compte de versement Stripe posés avant (lot W). | 🟢 |
| I— | Lecture des profils d'autrui | Profils lisibles par soi-même ou admin uniquement. | 🟢 |
| I— | Secrets committés | `.env` ignoré, `.env.example` fourni ; aucun secret en dur. | 🟢 |
| I— | Jetons passés dans l'URL (iCal `token`, ticket SSE) exportés dans les traces OpenTelemetry | `REDACTED_QUERY_PARAMS` masque leur valeur dans `url.query` (`tracing.ts`). | ✅ Lot X |
| I— | Texte libre publié sans modération (équipements d'une fiche) | Liste fermée `SITE_AMENITIES` ; le reste du contenu public repasse en modération (P1-12). | ✅ Lot X |

### D — Denial of service (déni de service)

| # | Vecteur | Mitigation | Remédiation |
|---|---------|-----------|-------------|
| D1 | Rate-limit contournable en multi-instances (compteurs en mémoire par réplique = `max × répliques`) ; IP spoofée via `X-Forwarded-For` mal configuré | **Rate-limit distribué Redis** (`rate-limit-redis`) quand `REDIS_URL` est défini ; **`trust proxy` configurable** (`TRUST_PROXY`, déf. 1 saut). | ✅ PR #45 |
| D2 | Bombardement de boîte mail via `forgot-password` / `resend-verification` répétés | **Délai minimal entre envois** par compte (`EMAIL_RESEND_COOLDOWN_MS`, déf. 60 s) ; réponse générique conservée. | ✅ PR #45 |
| D3 | Épuisement des sockets/mémoire par ouverture massive de connexions SSE longue durée | **Plafond de connexions SSE** par client (`SSE_MAX_CONNECTIONS_PER_CLIENT`, déf. 5) — par utilisateur (approbations) ou par IP (disponibilités) ; au-delà, `429`. | ✅ PR #48 |
| D— | Flood applicatif | Rate-limit global + auth (`express-rate-limit`) ; webhook Stripe exclu. | 🟢 |
| D— | Bombe de décompression d'image | Limite de pixels par défaut de `sharp` + bornage des dimensions. | ✅ PR #49 |
| D— | Relais d'emails par invitation d'organisation (inviter, retirer, ré-inviter) | 3 invitations par adresse et 50 par organisation sur 24 h (429, sans email). | ✅ Lot X |

### E — Elevation of privilege (élévation de privilège)

| # | Vecteur | Mitigation | Remédiation |
|---|---------|-----------|-------------|
| E1 | Auto-attribution du rôle `admin` depuis le client (ancien code `ADMIN2025BIKE` côté client) | Rôle **jamais dérivé du client** ; `admin` exige `ADMIN_SIGNUP_CODE` côté serveur et l'auto-inscription admin est **désactivée en prod par défaut** (`ADMIN_SIGNUP_ENABLED`). | ✅ PR #44 |
| E— | Accès à des ressources d'autrui (IDOR) | Middlewares `authenticate` + `requireRole`, contrôles de propriété (`owner(own)`), filtrage serveur des flux SSE. | 🟢 |
| E— | Invitation d'organisation acceptée après le départ de son auteur (manager retiré qui s'invite à une seconde adresse) | L'auteur est relu à l'acceptation, sous le verrou de l'organisation : membre, rôle qui invite ce rôle, compte actif ; ses invitations ouvertes sont retirées avec lui ou à la baisse de son rôle. | ✅ Lot AD |
| E— | **Clé PIN d'un site confiée au personnel** (`owner`, `manager`, `staff`) pour le contrôle hors ligne : qui la détient fabrique des PIN valides pour tout pass du site, sans réseau | **Risque accepté** (le contrôle hors ligne l'exige). Limité par : rotation de la clé (`rotateSitePinKeys`) à tout départ, baisse de rôle, effacement, détachement **et suspension** du compte ou de l'organisation (Lot AD) ; paquet hors ligne retiré de l'appareil sur un refus (403/404) ; entrée hors ligne revalidée par le serveur à la synchronisation. Un PIN fabriqué avec l'ancienne clé est refusé après la rotation. | 🟡 accepté |

## 4. Synthèse des remédiations (priorisation)

| Priorité | Items | PR | Statut |
|----------|-------|----|--------|
| **P0** | E1 (garde inscription admin) · T1 (échappement HTML emails) | #44 | ✅ |
| **P1** | S1 (refresh cookie httpOnly + CSP) | #43 | ✅ |
| **P1** | D1 (rate-limit Redis + trust proxy) · D2 (throttle emails) | #45 | ✅ |
| **P1** | I1 (ticket SSE éphémère) | #46 | ✅ |
| **P2** | R1 (audit des événements d'auth) | #47 | ✅ |
| **P2** | D3 (plafond de connexions SSE) | #48 | ✅ |
| **P2** | T4 (ré-encodage des images) | #49 | ✅ |

Toutes les recommandations issues de cette analyse sont **traitées et mergées**.

## 5. Invariants de sécurité à préserver

- Le rôle ne provient **jamais** de données contrôlées par le client.
- Montants et commissions **calculés côté serveur**, jamais confiance au client.
- Les profils ne sont pas lisibles publiquement (soi-même ou admin).
- Mots de passe bcrypt ; JWT d'accès courts + refresh en cookie `httpOnly` rotatif.
- Aucun secret committé (`.env` ignoré, `.env.example` fourni).
- Toute donnée utilisateur rendue dans du HTML (emails) est échappée.
- Toute image uploadée est ré-encodée avant stockage.

## 6. Pistes futures (hors périmètre traité)

- Authentification par SMS : **différée** (décision du 2026-12-05). Le SMS ne servira qu'à la vérification du numéro ou aux notifications, jamais comme facteur unique (détournement de ligne, interception) ; email + TOTP restent la référence.
- Revue de sécurité indépendante périodique (ex. `/security-review`).
- Surveillance/alerting sur les pics d'`auth.login_failed` (détection de credential stuffing)
  à partir du journal d'audit.

---

_Méthode : STRIDE. Voir aussi `DOCUMENTATION_TECHNIQUE.md` (§ Sécurité & Durcissement) pour
les détails d'implémentation._
