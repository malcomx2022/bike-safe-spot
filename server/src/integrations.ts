import { performance } from 'node:perf_hooks';
import { prisma } from './prisma.js';
import {
  env,
  assertProductionAdminSignup,
  assertProductionCronToken,
  assertProductionMetricsToken,
  assertProductionEmail,
  assertProductionPayments,
  assertProductionSecrets,
  assertProductionTrustProxy,
  assertProductionUrls,
  emailEnabled,
  pushEnabled,
  redisEnabled,
  stripeEnabled,
  tracingEnabled,
} from './env.js';
import { getStripe } from './stripe.js';
import { DEFAULT_SETTINGS, mediatorConfigured, type PlatformSettings } from './platformSettings.js';
import { sendEmail } from './email.js';
import { isAllowedPushEndpoint, sendPushToUser } from './push.js';
import { probeImageStorage, usingS3 } from './storage.js';
import { probeEvidenceStorage } from './evidence.js';
import { pingRedis } from './events.js';

// Page « Intégrations » de l'admin (phase 1) : état des services externes, tests sans effet de
// bord, liste « prêt pour la mise en ligne ». Tout est lu dans `env` : aucune clé ne se modifie
// ici et aucune valeur de secret ne sort — seulement « configuré » ou non, et le mode.

export const INTEGRATION_IDS = ['database', 'stripe', 'email', 'push', 'storage', 'redis', 'tracing', 'jobs'] as const;
export type IntegrationId = (typeof INTEGRATION_IDS)[number];

/** active : service réel ; test : clé de test ; mock : simulé ; disabled : non configuré ou coupé. */
export type IntegrationStatus = 'active' | 'test' | 'mock' | 'disabled';

export interface IntegrationView {
  id: IntegrationId;
  label: string;
  status: IntegrationStatus;
  details: string[];
  testable: boolean;
}

export interface ReadinessItem {
  id: string;
  label: string;
  /** true : le serveur refuserait de démarrer en production sans lui. */
  required: boolean;
  ok: boolean;
  hint: string;
}

export interface ProbeResult {
  ok: boolean;
  message: string;
  duration_ms: number;
}

const configured = (value: string) => (value ? 'configuré' : 'absent');

/** « toutes les 1 h », « coupée »… — fréquence d'une tâche planifiée, lisible. */
export function describeInterval(ms: number): string {
  if (ms <= 0) return 'coupée';
  if (ms === 60_000) return 'toutes les minutes';
  if (ms === 3_600_000) return 'toutes les heures';
  if (ms === 86_400_000) return 'tous les jours';
  const fmt = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',');
  if (ms < 60_000) return `toutes les ${fmt(ms / 1000)} s`;
  if (ms < 3_600_000) return `toutes les ${fmt(ms / 60_000)} min`;
  if (ms < 172_800_000) return `toutes les ${fmt(ms / 3_600_000)} h`;
  return `tous les ${fmt(ms / 86_400_000)} jours`;
}

function stripeStatus(): IntegrationStatus {
  if (!stripeEnabled()) return 'mock';
  return /^(sk|rk)_live_/.test(env.stripeSecretKey) ? 'active' : 'test';
}

export function listIntegrations(): IntegrationView[] {
  return [
    {
      id: 'database',
      label: 'Base de données (PostgreSQL)',
      status: 'active',
      details: ['Sondée aussi par /api/ready'],
      testable: true,
    },
    {
      id: 'stripe',
      label: 'Paiements (Stripe)',
      status: stripeStatus(),
      details: stripeEnabled()
        ? [
            `Webhook plateforme : ${configured(env.stripeWebhookSecret)}`,
            `Webhook comptes connectés : ${configured(env.stripeConnectWebhookSecret)}`,
            `Devise : ${env.stripeCurrency.toUpperCase()}`,
          ]
        : ['Aucune clé : paiements simulés, aucun argent ne circule'],
      testable: stripeEnabled(),
    },
    {
      id: 'email',
      label: 'Emails (Resend)',
      status: emailEnabled() ? 'active' : 'mock',
      details: [
        `Expéditeur : ${env.emailFrom}`,
        ...(emailEnabled() ? [] : ['Aucune clé : emails écrits dans les journaux, pas envoyés']),
      ],
      testable: true,
    },
    {
      id: 'push',
      label: 'Notifications push (Web Push)',
      status: pushEnabled() ? 'active' : 'disabled',
      details: pushEnabled() ? [`Contact VAPID : ${env.vapidSubject}`] : ['Clés VAPID absentes : aucune notification'],
      testable: pushEnabled(),
    },
    {
      id: 'storage',
      label: 'Stockage des images et preuves',
      status: 'active',
      details: usingS3()
        ? ['S3 : bucket public pour les images, bucket privé pour les preuves']
        : ['Disque du serveur : images publiques, preuves dans un dossier privé'],
      testable: true,
    },
    {
      id: 'redis',
      label: 'Redis (plusieurs instances)',
      status: redisEnabled() ? 'active' : 'disabled',
      details: redisEnabled()
        ? ['Temps réel et limiteur de débit partagés entre instances']
        : ['Une seule instance : temps réel et limiteur en mémoire'],
      testable: redisEnabled(),
    },
    {
      id: 'tracing',
      label: 'Traçage (OpenTelemetry)',
      status: tracingEnabled() ? 'active' : 'disabled',
      details: tracingEnabled() ? [`Service : ${env.otelServiceName}`] : ['Aucun collecteur configuré'],
      testable: false,
    },
    {
      id: 'jobs',
      label: 'Tâches planifiées',
      status: env.runSchedulers ? 'active' : 'disabled',
      details: [
        ...(env.runSchedulers ? [] : ['Planificateur coupé sur cette instance (RUN_SCHEDULERS=false)']),
        `Versements : ${describeInterval(env.payoutIntervalMs)}${
          env.payoutIntervalMs > 0 && !env.payoutAutoProcess ? ', sans virement automatique' : ''
        }`,
        `Rappels, relances et recouvrement : ${describeInterval(env.reminderIntervalMs)}`,
        `Expiration des réservations impayées : ${describeInterval(env.pendingExpiryIntervalMs)}`,
        `Purge de conservation : ${describeInterval(env.retentionIntervalMs)}`,
        `Cron externe (POST /api/jobs) : ${env.cronToken ? 'ouvert' : 'fermé'}`,
      ],
      testable: false,
    },
  ];
}

function passes(check: () => void): boolean {
  try {
    check();
    return true;
  } catch {
    return false;
  }
}

/**
 * Ce qui manque pour la production, lu dans la configuration de cette instance. Les contrôles
 * « requis » rejouent les gardes de démarrage (`assertProduction*`, `env.ts`) comme si
 * NODE_ENV valait production : en préproduction, la page dit ce qui bloquerait la mise en ligne.
 */
export function productionReadiness(
  settings: Pick<PlatformSettings, 'mediator_name' | 'mediator_url'> = DEFAULT_SETTINGS,
): ReadinessItem[] {
  const prod = 'production';
  // En développement, l'inscription admin est ouverte par défaut ; en production, seulement
  // si ADMIN_SIGNUP_ENABLED=true (même règle que `env.ts`).
  const adminSignupInProduction =
    env.nodeEnv === prod ? env.adminSignupEnabled : process.env.ADMIN_SIGNUP_ENABLED === 'true';
  return [
    {
      id: 'secrets',
      label: 'Secrets de signature forts',
      required: true,
      ok: passes(() => assertProductionSecrets({ ...env, nodeEnv: prod })),
      hint: 'JWT_ACCESS_SECRET, JWT_REFRESH_SECRET et ACCESS_SECRET : 32 caractères aléatoires au moins, tous différents.',
    },
    {
      id: 'payments',
      label: 'Paiement Stripe en clé live, avec son webhook',
      required: true,
      ok: passes(() => assertProductionPayments({ ...env, nodeEnv: prod })),
      hint: 'STRIPE_SECRET_KEY (sk_live_…) et STRIPE_WEBHOOK_SECRET (whsec_…).',
    },
    {
      id: 'email',
      label: 'Envoi d’emails réel',
      required: true,
      ok: passes(() => assertProductionEmail({ ...env, nodeEnv: prod })),
      hint: 'RESEND_API_KEY, et EMAIL_FROM sur un domaine vérifié (pas resend.dev).',
    },
    {
      id: 'urls',
      label: 'Adresses publiques en https',
      required: true,
      ok: passes(() => assertProductionUrls({ nodeEnv: prod, corsOrigin: env.corsOrigin, appUrl: env.appUrl })),
      hint: 'CORS_ORIGIN (origine seule, sans « / » final) et APP_URL : l’adresse https du site.',
    },
    {
      id: 'admin_signup',
      label: 'Inscription admin fermée ou protégée',
      required: true,
      ok: passes(() =>
        assertProductionAdminSignup({
          nodeEnv: prod,
          adminSignupEnabled: adminSignupInProduction,
          adminSignupCode: env.adminSignupCode,
        }),
      ),
      hint: 'Laisser ADMIN_SIGNUP_ENABLED vide, ou un ADMIN_SIGNUP_CODE de 32 caractères aléatoires.',
    },
    {
      id: 'cron_token',
      label: 'Jeton du cron externe vide ou fort',
      required: true,
      ok: passes(() => assertProductionCronToken({ nodeEnv: prod, cronToken: env.cronToken })),
      hint: 'CRON_TOKEN vide (voie fermée) ou 32 caractères aléatoires (openssl rand -hex 32).',
    },
    {
      id: 'real_payments',
      label: 'Paiements réels (pas de mode démo)',
      required: false,
      ok: !env.allowMockPayments,
      hint: 'Retirer ALLOW_MOCK_PAYMENTS : avec lui, les réservations sont confirmées sans encaissement réel.',
    },
    {
      id: 'real_emails',
      label: 'Emails réels (pas de mode démo)',
      required: false,
      ok: !env.allowMockEmails,
      hint: 'Retirer ALLOW_MOCK_EMAILS : avec lui, les emails ne partent pas.',
    },
    {
      id: 'trust_proxy',
      label: 'Proxy de confiance précis',
      required: true,
      ok: passes(() => assertProductionTrustProxy({ nodeEnv: prod, trustProxy: env.trustProxy })),
      hint: 'TRUST_PROXY : le nombre de proxys devant l’API (ex. 1) ou leurs adresses, jamais « true » (limites contournables par X-Forwarded-For).',
    },
    {
      id: 'scheduled_jobs',
      label: 'Tâches périodiques actives',
      required: true,
      ok: Boolean(env.cronToken) ||
        (env.runSchedulers && env.reminderIntervalMs > 0 && env.pendingExpiryIntervalMs > 0 && env.retentionIntervalMs > 0),
      hint: 'RUN_SCHEDULERS=true avec REMINDER/PENDING_EXPIRY/RETENTION_INTERVAL_MS non nuls, ou CRON_TOKEN (cron externe) : sinon ni relances, ni expiration des réservations impayées, ni purges. Plusieurs instances : une seule garde RUN_SCHEDULERS.',
    },
    {
      id: 'shared_storage',
      label: 'Images partagées entre instances',
      required: false,
      ok: !redisEnabled() || env.storageDriver === 's3',
      hint: 'Avec REDIS_URL (plusieurs instances), STORAGE_DRIVER=s3 : sur disque local, une image envoyée à une instance manque aux autres.',
    },
    {
      id: 'payouts',
      label: 'Versements aux hôtes planifiés',
      required: false,
      ok: (env.runSchedulers && env.payoutIntervalMs > 0) || Boolean(env.cronToken),
      hint: 'PAYOUT_INTERVAL_MS avec RUN_SCHEDULERS=true (planificateur intégré) ou CRON_TOKEN (cron externe) ; sinon, lancement manuel seulement.',
    },
    {
      id: 'push',
      label: 'Notifications push',
      required: false,
      ok: pushEnabled(),
      hint: 'VAPID_PUBLIC_KEY et VAPID_PRIVATE_KEY (npx web-push generate-vapid-keys).',
    },
    {
      id: 'retention',
      label: 'Durées de conservation actives (décision D5)',
      required: false,
      ok: env.accessEntryRetentionDays > 0 && env.auditPersonalDataRetentionDays > 0 && env.inactiveAccountRetentionDays > 0,
      hint: 'ACCESS_ENTRY_RETENTION_DAYS (90), AUDIT_PERSONAL_DATA_RETENTION_DAYS (365) et INACTIVE_ACCOUNT_RETENTION_DAYS (1095) : laisser les défauts, ne pas mettre 0.',
    },
    {
      id: 'host_compliance',
      label: "Hôtes identifiés et assurés avant l'approbation (D1, D3)",
      required: true,
      ok: env.hostComplianceRequired,
      hint: "HOST_COMPLIANCE_REQUIRED (vrai par défaut en production) : statut d'hôte, données DAC7 et attestation d'assurance exigés à l'approbation d'une fiche.",
    },
    {
      id: 'mediator',
      label: 'Médiateur de la consommation renseigné',
      required: true,
      ok: mediatorConfigured(settings),
      hint: 'Réglages de la plateforme : nom et site https du médiateur auquel la plateforme adhère (Code de la consommation L612-1).',
    },
    {
      id: 'metrics',
      label: 'Jeton des métriques',
      required: false,
      ok: Boolean(env.metricsToken) && passes(() => assertProductionMetricsToken({ nodeEnv: prod, metricsToken: env.metricsToken })),
      hint: 'METRICS_TOKEN de 32 caractères aléatoires : sans lui, /metrics est fermé en production (aucune supervision Prometheus).',
    },
  ];
}

/** Un message d'erreur externe, raccourci : il s'affiche à l'admin, il n'est jamais enregistré. */
function errorMessage(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  return text.length > 200 ? `${text.slice(0, 200)}…` : text;
}

async function runProbe(id: IntegrationId, admin: { id: string; email: string }): Promise<{ ok: boolean; message: string }> {
  switch (id) {
    case 'database':
      await prisma.$queryRaw`SELECT 1`;
      return { ok: true, message: 'La base répond.' };
    case 'stripe': {
      // Lecture seule : le solde du compte. Prouve que la clé est acceptée, sans rien créer.
      const balance = await getStripe()!.balance.retrieve();
      return { ok: true, message: `Clé acceptée par Stripe (compte en mode ${balance.livemode ? 'live' : 'test'}).` };
    }
    case 'email': {
      // Seulement à l'admin qui lance le test : jamais une adresse saisie.
      const sent = await sendEmail({
        to: admin.email,
        subject: 'Test d’envoi — BikeConciergerie',
        html: '<p>Cet email confirme que l’envoi fonctionne. Il a été demandé depuis la page Intégrations de l’administration.</p>',
      });
      if (!sent) return { ok: false, message: 'Le fournisseur a refusé l’envoi (détail dans les journaux du serveur).' };
      return {
        ok: true,
        message: emailEnabled()
          ? `Email envoyé à ${admin.email}.`
          : 'Mode simulé : l’email est écrit dans les journaux du serveur, pas envoyé.',
      };
    }
    case 'push': {
      const devices = (await prisma.pushSubscription.findMany({ where: { userId: admin.id }, select: { endpoint: true } }))
        .filter((s) => isAllowedPushEndpoint(s.endpoint)).length;
      if (devices === 0) {
        return { ok: false, message: 'Aucun appareil inscrit sur votre compte : activez les notifications dans votre profil.' };
      }
      const { sent, failed } = await sendPushToUser(admin.id, {
        title: 'Test de notification',
        body: 'Demandé depuis la page Intégrations.',
        url: '/admin/integrations',
      });
      return { ok: sent > 0, message: `Notification envoyée à ${sent} appareil(s), ${failed} en échec.` };
    }
    case 'storage':
      await probeImageStorage();
      await probeEvidenceStorage();
      return { ok: true, message: 'Images et preuves : stockage joignable et inscriptible.' };
    case 'redis':
      await pingRedis();
      return { ok: true, message: 'Redis répond.' };
    default:
      throw new Error(`Aucun test pour ${id}`);
  }
}

/** Lance le test d'un service. Une panne du service n'est pas une erreur de l'API : ok = false. */
export async function testIntegration(id: IntegrationId, admin: { id: string; email: string }): Promise<ProbeResult> {
  const start = performance.now();
  let outcome: { ok: boolean; message: string };
  try {
    outcome = await runProbe(id, admin);
  } catch (err) {
    outcome = { ok: false, message: `Échec : ${errorMessage(err)}` };
  }
  return { ...outcome, duration_ms: Math.round(performance.now() - start) };
}
