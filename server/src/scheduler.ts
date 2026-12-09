import { sendPassRenewalNotices } from './passWithdrawal.js';
import { processInactiveAccounts } from './inactivity.js';
import { promoteDueHostTerms } from './hostTerms.js';
import { sendInsuranceExpiryNotices } from './hostCompliance.js';
import { creditNoShowRelets } from './noShow.js';
import { env } from './env.js';
import { logger } from './logger.js';
import { ApiError } from './http.js';
import { runPayouts, processPayout, resumeStalePayouts } from './payouts.js';
import { sendDueReminders } from './reminders.js';
import { sendOverstayReminders, writeOffPrescribedOverstays } from './overstay.js';
import { runPenaltyRecovery } from './penaltyRecovery.js';
import { expirePendingReservations } from './reservationExpiry.js';
import { expirePendingPasses } from './passes.js';
import { applyRetention, purgeExpiredTokens, purgeDecidedReports } from './retention.js';
import { recoverUnwrittenAppRefunds, resolvePendingClawbacks } from './stripeSync.js';

/**
 * Lot E — socle commun des tâches périodiques.
 * - `runAtStart` : une première exécution peu après le démarrage (délai aléatoire, pour ne pas
 *   charger le démarrage ni lancer toutes les instances ensemble). Un simple `setInterval`
 *   repartait de zéro à chaque redémarrage : avec un déploiement par jour, une tâche
 *   quotidienne (purges RGPD) ne tournait jamais.
 * - Jamais deux passages d'une même tâche en même temps sur une instance (un passage lent est
 *   sauté, pas empilé).
 * - `stopSchedulers` coupe les minuteries et attend les passages en cours (arrêt propre).
 */
const timers = new Set<NodeJS.Timeout>();
const running = new Set<Promise<void>>();
let stopped = false;

export const STARTUP_DELAY_MIN_MS = 5_000;
export const STARTUP_DELAY_MAX_MS = 60_000;

export function startupDelayMs(random: () => number = Math.random): number {
  return Math.round(STARTUP_DELAY_MIN_MS + random() * (STARTUP_DELAY_MAX_MS - STARTUP_DELAY_MIN_MS));
}

/**
 * Lot AA : verrou unique par tâche, partagé par le planificateur, la voie cron externe
 * (`POST /api/jobs/:job`) et les passages manuels des admins. Chaque voie avait le sien : un
 * passage cron et le planificateur pouvaient tourner ensemble sur la même instance (sans écriture
 * en double grâce aux prises atomiques, mais en concurrence sur les mêmes lignes).
 */
export type JobLock = 'payouts' | 'reminders' | 'expire-pending' | 'retention';
const activeJobs = new Set<string>();

export const JOB_BUSY_MESSAGE = 'Un passage de cette tâche est déjà en cours';

/** Réserve la tâche ; false si un passage est déjà en cours sur l'instance. */
export function tryAcquireJob(lock: string): boolean {
  if (activeJobs.has(lock)) return false;
  activeJobs.add(lock);
  return true;
}

export function releaseJob(lock: string): void {
  activeJobs.delete(lock);
}

/** Lance `fn` sous le verrou de la tâche ; déjà en cours ⇒ 409. */
export async function runExclusive<T>(lock: JobLock, fn: () => Promise<T>): Promise<T> {
  if (!tryAcquireJob(lock)) throw new ApiError(409, JOB_BUSY_MESSAGE);
  try {
    return await fn();
  } finally {
    releaseJob(lock);
  }
}

export function scheduleJob(
  name: string,
  intervalMs: number,
  tick: () => Promise<void>,
  opts: { runAtStart: boolean; startDelayMs?: number; lock?: JobLock },
): void {
  stopped = false;
  const lock = opts.lock ?? name;
  const run = () => {
    if (stopped) return;
    // Un passage lent (ou lancé par le cron, ou par un admin) est sauté, pas empilé.
    if (!tryAcquireJob(lock)) return;
    const job = tick()
      .catch((err) => logger.error(`${name}.run_failed`, { error: String(err) }))
      .finally(() => {
        releaseJob(lock);
        running.delete(job);
      });
    running.add(job);
  };
  const interval = setInterval(run, intervalMs);
  interval.unref();
  timers.add(interval);
  if (opts.runAtStart) {
    const first = setTimeout(() => {
      timers.delete(first);
      run();
    }, opts.startDelayMs ?? startupDelayMs());
    first.unref();
    timers.add(first);
  }
}

/** Arrêt propre : plus aucun passage ne démarre, ceux en cours se terminent. */
export async function stopSchedulers(): Promise<void> {
  stopped = true;
  for (const t of timers) clearTimeout(t);
  timers.clear();
  await Promise.allSettled([...running]);
}

/**
 * Lot V — un passage de chaque tâche, partagé par le planificateur et la voie « cron externe »
 * (`POST /api/jobs/:job`, jeton `CRON_TOKEN`) : un cron fait exactement ce que fait le
 * planificateur, reprise des lots de versement restés en cours comprise.
 */
export async function runPayoutCycle(): Promise<{ created: number; resumed: number; processed: number }> {
  const created = await runPayouts();
  let resumed = 0;
  if (env.payoutAutoProcess) {
    // Lot Q : les lots restés en cours (virement au résultat inconnu, processus tombé) sont
    // repris ; chaque reprise cherche d'abord le virement chez Stripe.
    resumed = await resumeStalePayouts();
  }
  if (created.length > 0 && env.payoutAutoProcess) {
    await Promise.all(created.map((p) => processPayout(p.id)));
  }
  return { created: created.length, resumed, processed: env.payoutAutoProcess ? created.length : 0 };
}

/** Une étape d'un passage : une erreur est journalisée et signalée, les suivantes tournent. */
async function step<T>(name: string, failed: string[], fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    logger.error(`${name}_failed`, { error: String(err) });
    failed.push(name);
    return fallback;
  }
}

export async function runReminderCycle() {
  const failed: string[] = [];
  const sent = await step('reminders.run', failed, sendDueReminders, 0);
  // Relance des dépassements impayés (3 et 10 jours après le check-out).
  const overstay = await step('overstay.reminders_run', failed, sendOverstayReminders, 0);
  // Recouvrement (DECISIONS_JURIDIQUES § 7) : prescription des dépassements, facturation et
  // mise en demeure des pénalités non couvertes. Chaque écriture est une prise atomique.
  const writtenOff = await step('recovery.write_off', failed, writeOffPrescribedOverstays, 0);
  const penalties = await step('recovery.penalties', failed, runPenaltyRecovery, {
    invoiced: 0,
    noticed: 0,
    payments_released: 0,
  });
  // P1-11 : place relouée après une non-présentation ⇒ frais réduits (§ 2.2).
  const relets = await step('no_show.relets_run', failed, creditNoShowRelets, 0);
  // Lot Y : remboursements émis par l'application et jamais écrits (passé le délai de grâce).
  const appRefunds = await step('stripe.app_refund_recovery', failed, () => recoverUnwrittenAppRefunds(), 0);
  // Lot AB : reprises de la part hôte gardées après un remboursement au résultat inconnu,
  // tranchées après ce rattrapage (un remboursement qui a eu lieu vient d'être écrit).
  const clawbacks = await step('stripe.pending_clawbacks', failed, () => resolvePendingClawbacks(), { used: 0, returned: 0, waiting: 0 });
  // Lot AL : conditions des hôtes programmées et échues ; échéances des attestations d'assurance.
  const hostTerms = await step('host_terms.promote', failed, () => promoteDueHostTerms(), { host_terms_promoted: 0 });
  const insurance = await step('insurance.expiry_notices', failed, () => sendInsuranceExpiryNotices(), { insurance_notices_sent: 0 });
  // Lot AM (L215-1) : rappel avant la reconduction d'un pass annuel.
  const renewals = await step('pass.renewal_notices', failed, () => sendPassRenewalNotices(), { pass_renewal_notices_sent: 0 });
  return {
    result: {
      ...hostTerms,
      ...insurance,
      ...renewals,
      app_refunds_recovered: appRefunds,
      pending_clawbacks_returned: clawbacks.returned,
      no_show_relets_credited: relets,
      sent,
      overstay_reminders: overstay,
      overstays_written_off: writtenOff,
      penalties_invoiced: penalties.invoiced,
      penalties_noticed: penalties.noticed,
      penalty_payments_released: penalties.payments_released,
    },
    failed,
  };
}

export async function runPendingExpiryCycle() {
  const failed: string[] = [];
  const expired = await step('reservations.expiry_run', failed, expirePendingReservations, 0);
  const expiredPasses = await step('pass.expiry_run', failed, expirePendingPasses, 0);
  return { result: { expired, expired_passes: expiredPasses }, failed };
}

/** Somme des lignes et fichiers supprimés ou vidés par un passage de conservation. */
export function retentionTotal(run: Record<string, unknown>): number {
  return Object.values(run).reduce<number>((sum, v) => sum + (typeof v === 'number' ? v : 0), 0);
}

export async function runRetentionCycle() {
  const tokens = await purgeExpiredTokens();
  const retention = await applyRetention();
  // Lot AK (D5) : comptes inactifs depuis 3 ans, avertis 30 jours avant.
  const inactivity = await processInactiveAccounts();
  // Lot AL : un signalement tranché depuis un an perd son texte et l'adresse du signalant.
  const reports = { reports_purged: await purgeDecidedReports() };
  return { ...tokens, ...retention, ...inactivity, ...reports };
}

/**
 * Versements automatiques, coupés par défaut (PAYOUT_INTERVAL_MS = 0 ; sinon intervalle en ms).
 * Chaque passage crée les lots (`runPayouts`, rattachement gardé par `payoutId IS NULL`), reprend
 * les lots restés en cours (lot Q) puis les verse (`processPayout`, prise atomique et clé
 * d'idempotence Stripe) : deux instances ne versent jamais deux fois. En multi-instances, ne
 * lancer les tâches que sur une seule (RUN_SCHEDULERS=false ailleurs, lot R). Démarré par
 * index.ts, jamais par l'application de test.
 */
export function startPayoutScheduler(): void {
  if (env.payoutIntervalMs <= 0) {
    // Lot L : coupé par défaut ; en production, le dire au démarrage (comme les relances).
    if (env.nodeEnv === 'production') {
      logger.warn('payouts.scheduler_disabled', {
        detail: 'PAYOUT_INTERVAL_MS=0 : aucun versement automatique aux hôtes ; lancer POST /api/payouts/run (admin) ou un cron sur POST /api/jobs/payouts (CRON_TOKEN)',
      });
    }
    return;
  }

  const tick = async () => {
    try {
      const run = await runPayoutCycle();
      if (run.resumed > 0) logger.info('payouts.resumed', { batches: run.resumed });
      if (run.created > 0) logger.info('payouts.scheduled_run', { batches: run.created });
    } catch (err) {
      logger.error('payouts.scheduled_run_failed', { error: String(err) });
    }
  };

  // Pas de passage au démarrage : un lot de versement par redéploiement multiplierait les virements.
  scheduleJob('payouts.scheduler', env.payoutIntervalMs, tick, { runAtStart: false, lock: 'payouts' });
  logger.info('payouts.scheduler_enabled', { interval_ms: env.payoutIntervalMs });
}

/**
 * Tâche des rappels, active par défaut (REMINDER_INTERVAL_MS, 1 h ; 0 la coupe). Elle porte bien
 * plus que les rappels de réservation : relances des dépassements impayés, prescription,
 * facturation et mise en demeure des pénalités, places relouées après une non-présentation.
 * Chaque envoi ou écriture est une prise atomique (sans double envoi sur plusieurs instances).
 * Passage manuel : POST /api/admin/reminders/run.
 */
export function startReminderScheduler(): void {
  if (env.reminderIntervalMs <= 0) {
    // Lot E : coupé, ce passage emporte aussi relances, mises en demeure et prescription.
    if (env.nodeEnv === 'production') {
      logger.warn('reminders.scheduler_disabled', {
        detail: 'REMINDER_INTERVAL_MS=0 : relances de dépassement, recouvrement des pénalités et prescription ne tournent que par POST /api/admin/reminders/run ou un cron sur POST /api/jobs/reminders (CRON_TOKEN)',
      });
    }
    return;
  }

  const tick = async () => {
    const { result } = await runReminderCycle();
    if (result.sent > 0) logger.info('reminders.sent', { count: result.sent });
    if (result.overstay_reminders > 0) logger.info('overstay.reminders_sent', { count: result.overstay_reminders });
    const recovered =
      result.overstays_written_off + result.penalties_invoiced + result.penalties_noticed + result.penalty_payments_released;
    if (recovered > 0) logger.info('recovery.run', result);
    if (result.no_show_relets_credited > 0) logger.info('no_show.relets_credited', { count: result.no_show_relets_credited });
  };

  scheduleJob('reminders.scheduler', env.reminderIntervalMs, tick, { runAtStart: true, lock: 'reminders' });
  logger.info('reminders.scheduler_enabled', { interval_ms: env.reminderIntervalMs });
}

/**
 * Annulation périodique des réservations `pending` jamais payées (P1-11). Activée par défaut
 * (PENDING_EXPIRY_INTERVAL_MS, 60 s) ; sans effet si PENDING_RESERVATION_TTL_MINUTES vaut 0.
 * Sans danger sur plusieurs instances : chaque annulation est une prise atomique.
 */
/**
 * Lot V : PENDING_RESERVATION_TTL_MINUTES=0 ne coupe que l'expiration des réservations
 * (`expirePendingReservations` ne fait alors rien) ; la clôture des demandes de pass jamais
 * payées continue, sinon leurs places resteraient retenues. Seul l'intervalle à 0 arrête la tâche.
 */
export function pendingExpirySchedulerEnabled(cfg: { pendingExpiryIntervalMs: number }): boolean {
  return cfg.pendingExpiryIntervalMs > 0;
}

export function startPendingExpiryScheduler(): void {
  if (!pendingExpirySchedulerEnabled(env)) return;

  const tick = async () => {
    await runPendingExpiryCycle();
  };

  scheduleJob('reservations.expiry_scheduler', env.pendingExpiryIntervalMs, tick, { runAtStart: true, lock: 'expire-pending' });
  logger.info('reservations.expiry_scheduler_enabled', {
    interval_ms: env.pendingExpiryIntervalMs,
    ttl_minutes: env.pendingReservationTtlMinutes,
  });
}

/**
 * Purge de conservation (retention.ts), une fois par jour par défaut : jetons expirés, puis
 * durées de conservation si le déploiement les fixe. Les deux opérations sont idempotentes (un
 * double passage ne fait rien de plus) ; passage manuel : POST /api/admin/retention/run.
 */
export function startRetentionScheduler(): void {
  if (env.retentionIntervalMs <= 0) return;

  const tick = async () => {
    try {
      const run = await runRetentionCycle();
      // Lot AA : toutes les suppressions comptent (les images orphelines étaient oubliées).
      const total = retentionTotal(run);
      if (total > 0) logger.info('retention.run', run);
    } catch (err) {
      logger.error('retention.run_failed', { error: String(err) });
    }
  };

  scheduleJob('retention.scheduler', env.retentionIntervalMs, tick, { runAtStart: true, lock: 'retention' });
  logger.info('retention.scheduler_enabled', { interval_ms: env.retentionIntervalMs });
}
