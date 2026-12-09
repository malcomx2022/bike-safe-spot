import 'dotenv/config';
import path from 'node:path';

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

/**
 * Parses the TRUST_PROXY env into the value Express `trust proxy` expects. Unset defaults to
 * 1 (a single reverse proxy). 'true'/'false' toggle trusting all/none; a bare number is a hop
 * count; anything else (an IP or comma-separated subnet list) is passed through verbatim.
 */
export function parseTrustProxy(raw: string | undefined): boolean | number | string {
  if (raw === undefined || raw.trim() === '') return 1;
  const value = raw.trim();
  if (value.toLowerCase() === 'true') return true;
  if (value.toLowerCase() === 'false') return false;
  if (/^\d+$/.test(value)) return Number(value);
  return value;
}

const NODE_ENVS = ['development', 'test', 'production'] as const;
type NodeEnv = (typeof NODE_ENVS)[number];

/**
 * Lot E : NODE_ENV décide de tous les garde-fous de production (secrets, paiement, emails,
 * inscription admin, /metrics). Absent, l'ancien défaut `development` les coupait tous en
 * silence. Le serveur compilé (`dist/`, `npm start`) refuse donc de démarrer sans NODE_ENV ;
 * seul `tsx` (dev, seed, tests) garde le défaut `development`. Une valeur inconnue est refusée.
 *
 * Lot R : le serveur compilé est celui de la production. Un `.env` recopié de `.env.example`
 * porte `NODE_ENV="development"` et, sous systemd, `EnvironmentFile=` l'emporte sur
 * `Environment=NODE_ENV=production` : le serveur démarrait alors sans aucun garde-fou. Le
 * compilé refuse donc `development`/`test` sans l'opt-in explicite ALLOW_NON_PRODUCTION=true.
 */
export function resolveNodeEnv(raw: string | undefined, compiled: boolean, allowNonProduction = false): NodeEnv {
  const value = (raw ?? '').trim();
  if (!value) {
    if (compiled) {
      throw new Error(
        'NODE_ENV is required to start the compiled server: set NODE_ENV=production ' +
          '(or development/test explicitly). Without it every production safeguard would be off.',
      );
    }
    return 'development';
  }
  if (!(NODE_ENVS as readonly string[]).includes(value)) {
    throw new Error(`NODE_ENV="${value}" is not supported: use development, test or production.`);
  }
  if (compiled && value !== 'production' && !allowNonProduction) {
    throw new Error(
      `NODE_ENV="${value}" refused for the compiled server: it runs in production only. ` +
        'Check the .env file (copied from .env.example it says development, and a systemd ' +
        'EnvironmentFile= overrides Environment=). Set ALLOW_NON_PRODUCTION=true only for a local test of the build.',
    );
  }
  return value as NodeEnv;
}

// Exécuté depuis dist/ (JavaScript compilé) ou depuis les sources TypeScript (tsx, vitest).
const compiledBuild = import.meta.url.endsWith('.js');
const nodeEnv = resolveNodeEnv(
  process.env.NODE_ENV,
  compiledBuild,
  (process.env.ALLOW_NON_PRODUCTION ?? '') === 'true',
);

/**
 * Lot AA : intervalle d'une tâche périodique, en millisecondes. Une valeur illisible donnait NaN
 * et une valeur au-delà de 2 147 483 647 ms est ramenée à 1 ms par `setInterval` : la tâche
 * (versements compris) tournait alors en boucle. Refusé au démarrage, dans tous les
 * environnements : un entier, 0 (tâche coupée) ou entre 1 s et 24,8 jours.
 */
export const MAX_INTERVAL_MS = 2_147_483_647;
export const MIN_INTERVAL_MS = 1_000;

export function intervalMs(name: string, raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw.trim());
  if (!Number.isInteger(value) || value < 0 || value > MAX_INTERVAL_MS || (value > 0 && value < MIN_INTERVAL_MS)) {
    throw new Error(
      `${name} must be 0 (disabled) or an integer number of milliseconds between ${MIN_INTERVAL_MS} and ${MAX_INTERVAL_MS} (got "${raw}").`,
    );
  }
  return value;
}

/**
 * Lot AE (E3) : variable numérique lue au démarrage. `Number("15m")` donnait NaN sans erreur :
 * `AUTH_LOCK_DURATION_MS="15m"` faisait échouer (500) chaque verrouillage, qui ne se posait plus ;
 * une durée de conservation mal écrite coupait la purge sans rien dire. Refusée au démarrage,
 * dans tous les environnements : nombre fini, entier sauf mention, dans les bornes.
 */
export function numberEnv(
  name: string,
  raw: string | undefined,
  fallback: number,
  { min = 0, max = Number.MAX_SAFE_INTEGER, integer = true }: { min?: number; max?: number; integer?: boolean } = {},
): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw.trim());
  if (!Number.isFinite(value) || (integer && !Number.isInteger(value)) || value < min || value > max) {
    throw new Error(
      `${name} must be ${integer ? 'an integer' : 'a number'} between ${min} and ${max} (got "${raw}").`,
    );
  }
  return value;
}

const num = (name: string, fallback: number, bounds?: Parameters<typeof numberEnv>[3]) =>
  numberEnv(name, process.env[name], fallback, bounds);

export const env = {
  databaseUrl: required('DATABASE_URL'),
  jwtAccessSecret: required('JWT_ACCESS_SECRET'),
  jwtRefreshSecret: required('JWT_REFRESH_SECRET'),
  // Lot C2 : graine des clés d'accès (signature des QR, PIN). Vide ⇒ dérivée de JWT_ACCESS_SECRET.
  accessSecret: process.env.ACCESS_SECRET ?? '',
  jwtAccessTtl: process.env.JWT_ACCESS_TTL ?? '15m',
  jwtRefreshTtl: process.env.JWT_REFRESH_TTL ?? '30d',
  port: num('PORT', 4000, { min: 1, max: 65_535 }),
  corsOrigin: process.env.CORS_ORIGIN ?? 'http://localhost:8080',
  nodeEnv,
  // Express `trust proxy` setting — how many reverse-proxy hops to trust for the client
  // IP (X-Forwarded-For). This drives per-IP rate limiting, so a wrong value lets an
  // attacker spoof their IP (D — DoS). Defaults to 1 hop (single proxy). Values:
  // 'false'/'0' = don't trust (use the socket IP), 'true' = trust all (unsafe unless
  // fully internal), a number = hop count, or a comma-list of trusted IPs/subnets.
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
  // Optional bearer token guarding GET /metrics. Empty = open (scrape from a trusted net).
  metricsToken: process.env.METRICS_TOKEN ?? '',
  // Lot V : jeton des tâches lancées par un cron externe (POST /api/jobs/:job, en-tête
  // Authorization: Bearer). Vide = voie fermée (404). Jamais un jeton de personne.
  cronToken: process.env.CRON_TOKEN ?? '',
  // Lifetime of a single-use SSE connection ticket (default 30s). EventSource can't send an
  // Authorization header, so the client swaps its access token for a short-lived opaque
  // ticket (passed in the stream URL) instead of leaking the full JWT in query strings/logs.
  streamTicketTtlMs: num('STREAM_TICKET_TTL_MS', 30 * 1000, { min: 1000 }),
  // Max simultaneous SSE stream connections a single client may hold (per user for the
  // authenticated approvals stream, per IP for the public availability streams). SSE
  // connections are long-lived; a cap stops one client from opening thousands and
  // exhausting the server's sockets/memory (D — DoS). Default 5.
  sseMaxConnectionsPerClient: num('SSE_MAX_CONNECTIONS_PER_CLIENT', 5, { min: 1 }),
  // Lot V : flux publics de disponibilité, comptés par IP. Une IP partagée (bureau d'un
  // employeur, opérateur mobile) porte de nombreux visiteurs : 5 coupait le direct dès le
  // 6ᵉ. Défaut 50 ; à régler selon le trafic attendu derrière une même IP.
  sseMaxConnectionsPerIp: num('SSE_MAX_CONNECTIONS_PER_IP', 50, { min: 1 }),
  // Rate limiting (per IP). Disabled automatically under NODE_ENV=test.
  rateLimitWindowMs: num('RATE_LIMIT_WINDOW_MS', 15 * 60 * 1000, { min: 1000 }),
  rateLimitMax: num('RATE_LIMIT_MAX', 600, { min: 1 }),
  authRateLimitMax: num('AUTH_RATE_LIMIT_MAX', 30, { min: 1 }),
  // Account lockout: after this many consecutive failed logins, the account is
  // temporarily locked for the duration below (per-account, complements IP rate limiting).
  authMaxFailedAttempts: num('AUTH_MAX_FAILED_ATTEMPTS', 5, { min: 1 }),
  authLockDurationMs: num('AUTH_LOCK_DURATION_MS', 15 * 60 * 1000, { min: 1000 }),
  // Validity window of an emailed password-reset link (default 1 hour).
  passwordResetTtlMs: num('PASSWORD_RESET_TTL_MS', 60 * 60 * 1000, { min: 60_000 }),
  // Validity window of an emailed email-verification link (default 24 hours).
  emailVerificationTtlMs: num('EMAIL_VERIFICATION_TTL_MS', 24 * 60 * 60 * 1000, { min: 60_000 }),
  // Minimum delay between two password-reset / email-verification emails for the same
  // account (default 60s). Throttles mailbox flooding via repeated forgot-password /
  // resend-verification requests (D — DoS / email bombing).
  emailResendCooldownMs: num('EMAIL_RESEND_COOLDOWN_MS', 60 * 1000),
  adminSignupCode: process.env.ADMIN_SIGNUP_CODE ?? '',
  // Public admin self-registration is DISABLED by default in production (admins should be
  // provisioned out-of-band). Non-production defaults to enabled for dev/test convenience.
  // Set ADMIN_SIGNUP_ENABLED=true to explicitly allow it in production (code still required).
  // `||` (not `??`) : ADMIN_SIGNUP_ENABLED="" (valeur livrée par .env.example) doit compter
  // comme non renseigné et retomber sur le défaut par environnement, pas désactiver le dev.
  adminSignupEnabled:
    (process.env.ADMIN_SIGNUP_ENABLED || (nodeEnv !== 'production' ? 'true' : 'false')) === 'true',
  defaultCommissionRate: num('DEFAULT_COMMISSION_RATE', 0.15, { max: 1, integer: false }),
  stripeSecretKey: process.env.STRIPE_SECRET_KEY ?? '',
  stripePublishableKey: process.env.STRIPE_PUBLISHABLE_KEY ?? '',
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET ?? '',
  // Lot L : secret du point de réception « comptes connectés » (Stripe Connect). Les événements
  // d'un compte connecté (`account.updated`) y arrivent, signés par un secret distinct.
  stripeConnectWebhookSecret: process.env.STRIPE_CONNECT_WEBHOOK_SECRET ?? '',
  stripeCurrency: process.env.STRIPE_CURRENCY ?? 'eur',
  // Explicit opt-in to the mock payment driver in production (demos/staging). Without
  // it, production refuses to start with no Stripe key: otherwise every booking is
  // confirmed for free while commissions and payouts are still recorded as real.
  allowMockPayments: (process.env.ALLOW_MOCK_PAYMENTS ?? '') === 'true',
  // Public app URL, used for Stripe Connect onboarding return/refresh links.
  appUrl: process.env.APP_URL ?? process.env.CORS_ORIGIN ?? 'http://localhost:8080',
  resendApiKey: process.env.RESEND_API_KEY ?? '',
  // Lot E : opt-in explicite aux emails simulés (journalisés) en production (démo, préproduction).
  allowMockEmails: (process.env.ALLOW_MOCK_EMAILS ?? '') === 'true',
  emailFrom: process.env.EMAIL_FROM ?? 'BikeConciergerie <onboarding@resend.dev>',
  // Boîte de l'équipe commerciale prévenue à chaque prospect employeur (vide = aucune alerte).
  leadsNotifyEmail: process.env.LEADS_NOTIFY_EMAIL ?? '',
  // Local disk storage for uploaded images. Absolute path; defaults to <server>/uploads.
  uploadDir: process.env.UPLOAD_DIR
    ? path.resolve(process.env.UPLOAD_DIR)
    : path.resolve(process.cwd(), 'uploads'),
  // Preuves privées (photo de non-présentation, Décision 2) : jamais sous UPLOAD_DIR, qui est
  // servi publiquement sur /uploads. Défaut : <server>/evidence.
  evidenceDir: process.env.EVIDENCE_DIR
    ? path.resolve(process.env.EVIDENCE_DIR)
    : path.resolve(process.cwd(), 'evidence'),
  // Driver s3 : bucket **privé** distinct de S3_BUCKET (aucune URL publique), mêmes identifiants.
  evidenceS3Bucket: process.env.EVIDENCE_S3_BUCKET ?? '',
  // Max upload size per image, in bytes (default 5 MB).
  uploadMaxBytes: num('UPLOAD_MAX_BYTES', 5 * 1024 * 1024, { min: 1 }),
  // Image storage driver: 'local' (disk, served on /uploads) or 's3' (S3/MinIO).
  storageDriver: (process.env.STORAGE_DRIVER ?? 'local') as 'local' | 's3',
  s3Bucket: process.env.S3_BUCKET ?? '',
  s3Region: process.env.S3_REGION ?? 'us-east-1',
  s3Endpoint: process.env.S3_ENDPOINT ?? '', // set for MinIO / non-AWS
  s3AccessKeyId: process.env.S3_ACCESS_KEY_ID ?? '',
  s3SecretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? '',
  s3ForcePathStyle: (process.env.S3_FORCE_PATH_STYLE ?? '') === 'true', // true for MinIO
  // Public base URL for stored objects (e.g. https://cdn… or the MinIO bucket URL).
  s3PublicUrl: process.env.S3_PUBLIC_URL ?? '',
  // Lot R : cette instance lance-t-elle les tâches périodiques (versements, relances, expiration,
  // conservation) ? Chaque écriture de ces tâches est une prise atomique, donc deux instances ne
  // font jamais deux fois la même chose ; mais en multi-instances, n'en garder qu'une (false
  // ailleurs) évite le travail en double et les requêtes concurrentes. Défaut : true.
  runSchedulers: (process.env.RUN_SCHEDULERS ?? 'true') !== 'false',
  // Periodic automatic payout runs. 0/unset disables the in-process scheduler
  // (run payouts manually via POST /api/payouts/run, or from an external cron).
  payoutIntervalMs: intervalMs('PAYOUT_INTERVAL_MS', process.env.PAYOUT_INTERVAL_MS, 0),
  // When the scheduler runs, also attempt disbursement of the created batches.
  payoutAutoProcess: (process.env.PAYOUT_AUTO_PROCESS ?? 'true') !== 'false',
  // Periodic "upcoming reservation" reminder emails. 0 disables the in-process scheduler
  // (run manually via POST /api/admin/reminders/run, or from an external cron).
  // Lot E : actif par défaut (1 h) — il porte aussi les relances de dépassement, la
  // facturation et la mise en demeure des pénalités, la prescription et les places relouées.
  reminderIntervalMs: intervalMs('REMINDER_INTERVAL_MS', process.env.REMINDER_INTERVAL_MS, 3_600_000),
  // How many hours before start a reservation reminder is sent.
  reminderLeadHours: num('REMINDER_LEAD_HOURS', 24, { min: 1 }),
  // Purge quotidienne (retention.ts) : jetons expirés, et durées de conservation ci-dessous.
  // 0 coupe le planificateur intégré (passage manuel : POST /api/admin/retention/run).
  retentionIntervalMs: intervalMs('RETENTION_INTERVAL_MS', process.env.RETENTION_INTERVAL_MS, 86_400_000),
  // Durées de conservation (RELECTURE_JURIDIQUE § 3), en jours ; 0 = pas de purge.
  // Lot AK (décision D5) : passages 90 jours (référentiel CNIL du contrôle d'accès), IP et email
  // du journal d'audit 365 jours (décret 2021-1362, données d'identification d'un hébergeur).
  accessEntryRetentionDays: num('ACCESS_ENTRY_RETENTION_DAYS', 90),
  auditPersonalDataRetentionDays: num('AUDIT_PERSONAL_DATA_RETENTION_DAYS', 365),
  // Lot AK (D5) : un compte sans connexion depuis ce nombre de jours est effacé (anonymisé), après
  // un email d'avertissement 30 jours avant (`inactivity.ts`). 0 coupe ; sinon un an au moins.
  inactiveAccountRetentionDays: num('INACTIVE_ACCOUNT_RETENTION_DAYS', 1095, { max: 3650 }),
  // Lot AL (D1, D3) : une fiche n'est approuvée que si son hôte a déclaré son statut (et ses
  // données DAC7) et déposé une attestation d'assurance acceptée et valide. Actif par défaut en
  // production (le couper y est refusé au démarrage) ; coupé ailleurs sauf HOST_COMPLIANCE_REQUIRED=true.
  hostComplianceRequired:
    (process.env.HOST_COMPLIANCE_REQUIRED || (nodeEnv === 'production' ? 'true' : 'false')) === 'true',
  // P1-11 : délai de paiement d'une réservation `pending`, en minutes ; au-delà elle est
  // annulée et sa place libérée. 0 désactive l'expiration.
  pendingReservationTtlMinutes: num('PENDING_RESERVATION_TTL_MINUTES', 30),
  // Fréquence du passage qui annule les réservations échues. 0 désactive le planificateur
  // intégré (passage manuel par POST /api/admin/reservations/expire-pending/run, ou cron externe).
  pendingExpiryIntervalMs: intervalMs('PENDING_EXPIRY_INTERVAL_MS', process.env.PENDING_EXPIRY_INTERVAL_MS, 60_000),
  // Optional Redis pub/sub backing the availability SSE bus. Empty = in-process
  // EventEmitter only (single instance). Set REDIS_URL (redis[s]://…) to fan availability
  // changes out across every API replica so SSE clients on any node see them.
  redisUrl: process.env.REDIS_URL ?? '',
  // Channel name used for the availability pub/sub (must match across replicas).
  // Lot V : délai maximal d'une commande Redis (limiteur, tickets SSE, publication). Redis
  // injoignable ⇒ la commande échoue vite au lieu d'attendre la reconnexion sans fin.
  redisCommandTimeoutMs: num('REDIS_COMMAND_TIMEOUT_MS', 1000, { min: 1 }),
  redisAvailabilityChannel: process.env.REDIS_AVAILABILITY_CHANNEL ?? 'bikeconciergerie:availability',
  // OpenTelemetry distributed tracing (opt-in). Empty = disabled. Set to an OTLP/HTTP
  // collector base URL (e.g. http://otel-collector:4318) to export spans.
  otelExporterEndpoint: process.env.OTEL_EXPORTER_OTLP_ENDPOINT ?? '',
  otelServiceName: process.env.OTEL_SERVICE_NAME ?? 'bikeconciergerie-api',
  otelServiceVersion: process.env.OTEL_SERVICE_VERSION ?? '1.0.0',
  // Structured logging. LOG_LEVEL filters output (debug<info<warn<error). LOG_FORMAT
  // 'json' emits one JSON object per line (for log aggregation); 'pretty' is human
  // readable. Defaults: json in production, pretty otherwise; silent under test.
  logLevel: process.env.LOG_LEVEL ?? 'info',
  logFormat: process.env.LOG_FORMAT ?? '',
  // Web Push (VAPID). Leave the keys empty to disable push (no-op). Generate a keypair
  // with `npx web-push generate-vapid-keys`. VAPID_SUBJECT is a mailto: or https: contact.
  vapidPublicKey: process.env.VAPID_PUBLIC_KEY ?? '',
  vapidPrivateKey: process.env.VAPID_PRIVATE_KEY ?? '',
  vapidSubject: process.env.VAPID_SUBJECT ?? 'mailto:support@bikeconciergerie.com',
  // SameSite policy for the refresh-token cookie. 'lax' works for same-site and dev; set
  // 'none' when the frontend and API are on different sites (cookie then also Secure).
  refreshCookieSameSite: ((process.env.REFRESH_COOKIE_SAMESITE ?? 'lax').toLowerCase() as
    | 'lax'
    | 'strict'
    | 'none'),
};

/**
 * Fail fast in production on weak/default JWT secrets (anti-forgery hardening). A short or
 * placeholder secret lets an attacker mint valid tokens (spoofing / privilege escalation).
 * A no-op outside production. Exported for testing.
 */
export function assertProductionSecrets(cfg: {
  nodeEnv: string;
  jwtAccessSecret: string;
  jwtRefreshSecret: string;
  accessSecret?: string;
}): void {
  if (cfg.nodeEnv !== 'production') return;
  // Lot L : sans ACCESS_SECRET, les clés des QR et des PIN dérivent de JWT_ACCESS_SECRET —
  // changer ce dernier après un incident invaliderait tous les QR et paquets hors ligne.
  if (!cfg.accessSecret) {
    throw new Error(
      'ACCESS_SECRET is required in production: site access keys (QR, PIN) must not depend on JWT_ACCESS_SECRET. ' +
        'On a deployment that already issued QR codes, set it to the current JWT_ACCESS_SECRET value to keep them valid.',
    );
  }
  const weak = /^(change-?me|secret|dev|test|placeholder)/i;
  for (const [name, value] of [
    ['JWT_ACCESS_SECRET', cfg.jwtAccessSecret],
    ['JWT_REFRESH_SECRET', cfg.jwtRefreshSecret],
    ['ACCESS_SECRET', cfg.accessSecret],
  ] as const) {
    if (value.length < 32 || weak.test(value)) {
      throw new Error(`${name} is too weak for production: use a random secret of at least 32 characters.`);
    }
  }
  if (cfg.jwtAccessSecret === cfg.jwtRefreshSecret) {
    throw new Error('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must differ.');
  }
}

assertProductionSecrets(env);

/**
 * Fail fast in production when no Stripe key is configured: the API would otherwise
 * run its mock payment driver there — confirm without charging, create a commission
 * and a "successful" payout — and the books would look settled while no money moved.
 * A deployment that really wants the mock (staging, demo) must opt in explicitly.
 *
 * With a real key, the webhook signing secret is required too: without it the webhook
 * answers 200 and processes nothing, so pass renewals (`invoice.paid`), refunds and
 * disputes made in Stripe, and payments confirmed only by the webhook would be silently
 * lost. A Stripe signing secret always starts with `whsec_` (catches a pasted API key).
 */
export function assertProductionPayments(cfg: {
  nodeEnv: string;
  stripeSecretKey: string;
  allowMockPayments: boolean;
  stripeWebhookSecret?: string;
  stripeConnectWebhookSecret?: string;
}): void {
  if (cfg.nodeEnv !== 'production') return;
  // Lot L : facultatif (le compte est aussi relu chez Stripe), mais un secret collé doit en être un.
  if (cfg.stripeConnectWebhookSecret && !cfg.stripeConnectWebhookSecret.startsWith('whsec_')) {
    throw new Error('STRIPE_CONNECT_WEBHOOK_SECRET must be a Stripe signing secret (whsec_…).');
  }
  if (!cfg.stripeSecretKey && !cfg.allowMockPayments) {
    throw new Error(
      'STRIPE_SECRET_KEY is required in production (mock payments are disabled). ' +
        'Set ALLOW_MOCK_PAYMENTS=true only for an explicit demo/staging deployment.',
    );
  }
  // Lot AA : une clé de test encaisse « pour de faux » — réservations confirmées, commissions et
  // versements écrits sans argent réel. Même opt-in que le mode simulé (démo, préproduction).
  if (cfg.stripeSecretKey && !/^(sk|rk)_live_/.test(cfg.stripeSecretKey) && !cfg.allowMockPayments) {
    throw new Error(
      'STRIPE_SECRET_KEY must be a live key (sk_live_… or rk_live_…) in production. ' +
        'Set ALLOW_MOCK_PAYMENTS=true only for an explicit demo/staging deployment with test keys.',
    );
  }
  if (cfg.stripeSecretKey && !(cfg.stripeWebhookSecret ?? '').startsWith('whsec_')) {
    throw new Error(
      'STRIPE_WEBHOOK_SECRET is required in production when STRIPE_SECRET_KEY is set: ' +
        "copy the endpoint's signing secret (whsec_…) from the Stripe dashboard. " +
        'Without it, webhooks (pass renewals, refunds, disputes) are ignored.',
    );
  }
}

assertProductionPayments(env);

/**
 * Lot E : en production, les emails partent vraiment. Sans RESEND_API_KEY ils n'étaient que
 * journalisés — réinitialisation de mot de passe, invitations, mises en demeure perdues sans
 * bruit. L'expéditeur de test de Resend (`onboarding@resend.dev`) ne livre qu'au titulaire
 * du compte : EMAIL_FROM doit nommer un domaine vérifié. ALLOW_MOCK_EMAILS=true : démo seulement.
 */
export function assertProductionEmail(cfg: {
  nodeEnv: string;
  resendApiKey: string;
  emailFrom: string;
  allowMockEmails: boolean;
}): void {
  if (cfg.nodeEnv !== 'production' || cfg.allowMockEmails) return;
  if (!cfg.resendApiKey) {
    throw new Error(
      'RESEND_API_KEY is required in production: without it emails (password resets, ' +
        'invitations, formal notices) are only logged. Set ALLOW_MOCK_EMAILS=true only for a demo.',
    );
  }
  if (/@resend\.dev\b/i.test(cfg.emailFrom)) {
    throw new Error('EMAIL_FROM must use a verified sending domain in production (not resend.dev).');
  }
}

assertProductionEmail(env);

/**
 * Lot E : en production, CORS_ORIGIN et APP_URL sont obligatoires et en https. Leur défaut
 * `http://localhost:8080` envoyait les liens des emails (vérification, mot de passe, paiement)
 * et les retours Stripe Connect vers localhost, et fermait l'API au vrai front.
 */
export function assertProductionUrls(cfg: { nodeEnv: string; corsOrigin?: string; appUrl?: string }): void {
  if (cfg.nodeEnv !== 'production') return;
  for (const [name, value] of [
    ['CORS_ORIGIN', cfg.corsOrigin],
    ['APP_URL', cfg.appUrl],
  ] as const) {
    let url: URL | null = null;
    try {
      url = value ? new URL(value) : null;
    } catch {
      url = null;
    }
    if (!url || url.protocol !== 'https:' || /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(url.hostname)) {
      throw new Error(`${name} must be set to the public https:// address of the frontend in production.`);
    }
    // Lot AA : CORS_ORIGIN est comparé tel quel à l'en-tête Origin du navigateur
    // (`https://app.exemple.fr`, sans « / » final ni chemin) : avec un « / » ou un chemin, toutes
    // les requêtes du front étaient refusées.
    if (name === 'CORS_ORIGIN' && value !== url.origin) {
      throw new Error(`CORS_ORIGIN must be an origin only, without trailing slash or path (expected "${url.origin}").`);
    }
  }
}

assertProductionUrls({
  nodeEnv: env.nodeEnv,
  corsOrigin: process.env.CORS_ORIGIN,
  appUrl: process.env.APP_URL || process.env.CORS_ORIGIN,
});

/**
 * Lot R : en production, l'inscription admin ouverte (ADMIN_SIGNUP_ENABLED=true) n'est protégée
 * que par ADMIN_SIGNUP_CODE. Le code livré par `.env.example` ou un code court se devine : il
 * donnerait le rôle admin à qui le trouve. Fermée (défaut), le code n'est pas utilisé.
 */
export function assertProductionAdminSignup(cfg: {
  nodeEnv: string;
  adminSignupEnabled: boolean;
  adminSignupCode: string;
}): void {
  if (cfg.nodeEnv !== 'production' || !cfg.adminSignupEnabled) return;
  if (cfg.adminSignupCode.length < 32 || /^(change-?me|secret|admin|dev|test|placeholder)/i.test(cfg.adminSignupCode)) {
    throw new Error(
      'ADMIN_SIGNUP_CODE is too weak while ADMIN_SIGNUP_ENABLED=true in production: use a random code of at ' +
        'least 32 characters, or leave admin signup closed and provision admins with the seed.',
    );
  }
}

assertProductionAdminSignup(env);

/**
 * Lot V : `CRON_TOKEN` ouvre les tâches de fond (versements compris) à qui le présente. En
 * production, un jeton court ou d'exemple bloque le démarrage ; vide, la voie reste fermée.
 */
export function assertProductionCronToken(cfg: { nodeEnv: string; cronToken: string }): void {
  if (cfg.nodeEnv !== 'production' || !cfg.cronToken) return;
  if (cfg.cronToken.length < 32 || /^(change-?me|secret|cron|dev|test|placeholder)/i.test(cfg.cronToken)) {
    throw new Error(
      'CRON_TOKEN is too weak in production: use a random token of at least 32 characters ' +
        '(openssl rand -hex 32), or leave it empty to close POST /api/jobs.',
    );
  }
}

assertProductionCronToken(env);

/**
 * Lot AE (E3) : `TRUST_PROXY=true` fait confiance à toute la chaîne `X-Forwarded-For`, que le
 * client écrit lui-même : `req.ip` devient choisi par lui, et les limiteurs (connexion, SSE par
 * IP) se contournent en changeant d'en-tête. En production, un nombre de proxys ou leurs adresses.
 */
export function assertProductionTrustProxy(cfg: { nodeEnv: string; trustProxy: boolean | number | string }): void {
  if (cfg.nodeEnv === 'production' && cfg.trustProxy === true) {
    throw new Error(
      'TRUST_PROXY=true is refused in production: any client could choose its own IP (X-Forwarded-For) ' +
        'and bypass the rate limits. Set the number of reverse proxies (e.g. 1) or their addresses.',
    );
  }
}

assertProductionTrustProxy(env);

/** Lot AJ (E3) : forme d'une durée de jeton, la seule que lit aussi le cookie (`cookies.ts`). */
const DURATION_PATTERN = /^(\d+)([smhd])$/;
const DURATION_UNIT_MS: Record<string, number> = { s: 1e3, m: 60e3, h: 3600e3, d: 86400e3 };

/** Durée `<nombre><s|m|h|d>` en millisecondes, ou null si la forme n'est pas celle-là. */
export function durationMs(raw: string): number | null {
  const m = DURATION_PATTERN.exec(raw.trim());
  if (!m || Number(m[1]) <= 0) return null;
  return Number(m[1]) * DURATION_UNIT_MS[m[2]];
}

/**
 * Lot AJ (E3) : trois réglages n'étaient pas vérifiés. `JWT_*_TTL` est lu par jsonwebtoken
 * (« 30 days » accepté) mais le cookie de rafraîchissement ne comprend que « 30d » : une autre
 * forme le faisait retomber en silence sur 30 jours, sans rapport avec le jeton. Une valeur de
 * `REFRESH_COOKIE_SAMESITE` inconnue était passée telle quelle au cookie, et un `STORAGE_DRIVER`
 * mal écrit (« S3 », « minio ») rangeait les images sur le disque. Refusés au démarrage, dans
 * tous les environnements ; le jeton d'accès doit vivre moins longtemps que la session.
 */
export function assertConfigFormats(cfg: {
  jwtAccessTtl: string;
  jwtRefreshTtl: string;
  refreshCookieSameSite: string;
  storageDriver: string;
}): void {
  const access = durationMs(cfg.jwtAccessTtl);
  const refresh = durationMs(cfg.jwtRefreshTtl);
  for (const [name, value, parsed] of [
    ['JWT_ACCESS_TTL', cfg.jwtAccessTtl, access],
    ['JWT_REFRESH_TTL', cfg.jwtRefreshTtl, refresh],
  ] as const) {
    if (parsed === null) {
      throw new Error(`${name}="${value}" is invalid: use a positive number followed by s, m, h or d (e.g. 15m, 30d).`);
    }
  }
  if (access! >= refresh!) {
    throw new Error('JWT_ACCESS_TTL must be shorter than JWT_REFRESH_TTL.');
  }
  if (!['lax', 'strict', 'none'].includes(cfg.refreshCookieSameSite)) {
    throw new Error(`REFRESH_COOKIE_SAMESITE="${cfg.refreshCookieSameSite}" is invalid: use lax, strict or none.`);
  }
  if (!['local', 's3'].includes(cfg.storageDriver)) {
    throw new Error(`STORAGE_DRIVER="${cfg.storageDriver}" is invalid: use local or s3.`);
  }
}

assertConfigFormats(env);

/** Lot AK (D5) : sous un an, l'effacement viserait des comptes simplement saisonniers. */
export function assertInactiveAccountRetention(days: number): void {
  if (days !== 0 && days < 365) {
    throw new Error('INACTIVE_ACCOUNT_RETENTION_DAYS must be 0 (disabled) or at least 365 days.');
  }
}

assertInactiveAccountRetention(env.inactiveAccountRetentionDays);

/** Lot AL : en production, une fiche ne s'approuve jamais sans hôte identifié et assuré. */
export function assertProductionHostCompliance(cfg: { nodeEnv: string; hostComplianceRequired: boolean }): void {
  if (cfg.nodeEnv === 'production' && !cfg.hostComplianceRequired) {
    throw new Error('HOST_COMPLIANCE_REQUIRED=false is refused in production (host status, DAC7 data and insurance are mandatory).');
  }
}

assertProductionHostCompliance(env);

/**
 * Lot AJ (E5) : `METRICS_TOKEN` ouvre `/metrics` (routes, volumes, erreurs) à qui le présente. En
 * production, un jeton court ou d'exemple bloque le démarrage, comme `CRON_TOKEN` ; vide,
 * `/metrics` reste fermé.
 */
export function assertProductionMetricsToken(cfg: { nodeEnv: string; metricsToken: string }): void {
  if (cfg.nodeEnv !== 'production' || !cfg.metricsToken) return;
  if (cfg.metricsToken.length < 32 || /^(change-?me|secret|metrics|dev|test|placeholder)/i.test(cfg.metricsToken)) {
    throw new Error(
      'METRICS_TOKEN is too weak in production: use a random token of at least 32 characters ' +
        '(openssl rand -hex 32), or leave it empty to keep /metrics closed.',
    );
  }
}

assertProductionMetricsToken(env);

/**
 * Lot R : la configuration des preuves privées (photos des constats de non-présentation) n'était
 * vérifiée qu'au premier envoi — l'hôte recevait une erreur 500 au moment du constat. Elle l'est
 * désormais au démarrage, dans tous les environnements : driver s3 ⇒ EVIDENCE_S3_BUCKET renseigné
 * et distinct du bucket public ; driver local ⇒ EVIDENCE_DIR hors de UPLOAD_DIR (servi sur /uploads).
 */
export function assertEvidenceStorage(cfg: {
  storageDriver: string;
  s3Bucket: string;
  evidenceS3Bucket: string;
  uploadDir: string;
  evidenceDir: string;
}): void {
  if (cfg.storageDriver === 's3') {
    if (!cfg.evidenceS3Bucket) {
      throw new Error('STORAGE_DRIVER=s3 requires EVIDENCE_S3_BUCKET (private bucket for no-show evidence).');
    }
    if (cfg.evidenceS3Bucket === cfg.s3Bucket) {
      throw new Error('EVIDENCE_S3_BUCKET must differ from S3_BUCKET (public images).');
    }
    return;
  }
  const rel = path.relative(cfg.uploadDir, cfg.evidenceDir);
  if (cfg.evidenceDir === cfg.uploadDir || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
    throw new Error('EVIDENCE_DIR must not be inside UPLOAD_DIR, which is served publicly on /uploads.');
  }
}

assertEvidenceStorage(env);

/** True when real Stripe keys are configured; otherwise the API runs in mock mode. */
export const stripeEnabled = () => Boolean(env.stripeSecretKey);

/** True when an email provider is configured; otherwise emails are logged (mock). */
export const emailEnabled = () => Boolean(env.resendApiKey);

/** True when a Redis URL is configured; otherwise the availability bus is in-process only. */
export const redisEnabled = () => Boolean(env.redisUrl);

/** True when an OTLP endpoint is configured; otherwise tracing is a no-op. */
export const tracingEnabled = () => Boolean(env.otelExporterEndpoint);

/** True when VAPID keys are configured; otherwise Web Push is a no-op. */
export const pushEnabled = () => Boolean(env.vapidPublicKey && env.vapidPrivateKey);
