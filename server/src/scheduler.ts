import { creditNoShowRelets } from './noShow.js';
import { env } from './env.js';
import { logger } from './logger.js';
import { runPayouts, processPayout, resumeStalePayouts } from './payouts.js';
import { sendDueReminders } from './reminders.js';
import { sendOverstayReminders, writeOffPrescribedOverstays } from './overstay.js';
import { runPenaltyRecovery } from './penaltyRecovery.js';
import { expirePendingReservations } from './reservationExpiry.js';
import { expirePendingPasses } from './passes.js';
import { applyRetention, purgeExpiredTokens } from './retention.js';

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

export function scheduleJob(
  name: string,
  intervalMs: number,
  tick: () => Promise<void>,
  opts: { runAtStart: boolean; startDelayMs?: number },
): void {
  stopped = false;
  let busy = false;
  const run = () => {
    if (busy || stopped) return;
    busy = true;
    const job = tick()
      .catch((err) => logger.error(`${name}.run_failed`, { error: String(err) }))
      .finally(() => {
        busy = false;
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
        detail: 'PAYOUT_INTERVAL_MS=0 : aucun versement automatique aux hôtes ; lancer POST /api/payouts/run (admin) ou un cron externe',
      });
    }
    return;
  }

  const tick = async () => {
    try {
      const created = await runPayouts();
      if (env.payoutAutoProcess) {
        // Lot Q : les lots restés en cours (virement au résultat inconnu, processus tombé) sont
        // repris ; chaque reprise cherche d'abord le virement chez Stripe.
        const resumed = await resumeStalePayouts();
        if (resumed > 0) logger.info('payouts.resumed', { batches: resumed });
      }
      if (created.length > 0 && env.payoutAutoProcess) {
        await Promise.all(created.map((p) => processPayout(p.id)));
      }
      if (created.length > 0) {
        logger.info('payouts.scheduled_run', { batches: created.length });
      }
    } catch (err) {
      logger.error('payouts.scheduled_run_failed', { error: String(err) });
    }
  };

  // Pas de passage au démarrage : un lot de versement par redéploiement multiplierait les virements.
  scheduleJob('payouts.scheduler', env.payoutIntervalMs, tick, { runAtStart: false });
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
        detail: 'REMINDER_INTERVAL_MS=0 : relances de dépassement, recouvrement des pénalités et prescription ne tournent que par POST /api/admin/reminders/run',
      });
    }
    return;
  }

  const tick = async () => {
    try {
      const sent = await sendDueReminders();
      if (sent > 0) {
        logger.info('reminders.sent', { count: sent });
      }
    } catch (err) {
      logger.error('reminders.scheduled_run_failed', { error: String(err) });
    }
    // Relance des dépassements impayés (3 et 10 jours après le check-out).
    try {
      const sent = await sendOverstayReminders();
      if (sent > 0) logger.info('overstay.reminders_sent', { count: sent });
    } catch (err) {
      logger.error('overstay.reminders_run_failed', { error: String(err) });
    }
    // Recouvrement (DECISIONS_JURIDIQUES § 7) : prescription des dépassements, facturation et
    // mise en demeure des pénalités non couvertes. Chaque écriture est une prise atomique.
    try {
      const writtenOff = await writeOffPrescribedOverstays();
      const penalties = await runPenaltyRecovery();
      if (writtenOff + penalties.invoiced + penalties.noticed + penalties.payments_released > 0) {
        logger.info('recovery.run', { overstays_written_off: writtenOff, ...penalties });
      }
    } catch (err) {
      logger.error('recovery.run_failed', { error: String(err) });
    }
    // P1-11 : place relouée après une non-présentation ⇒ frais réduits (§ 2.2).
    try {
      const credited = await creditNoShowRelets();
      if (credited > 0) logger.info('no_show.relets_credited', { count: credited });
    } catch (err) {
      logger.error('no_show.relets_run_failed', { error: String(err) });
    }
  };

  scheduleJob('reminders.scheduler', env.reminderIntervalMs, tick, { runAtStart: true });
  logger.info('reminders.scheduler_enabled', { interval_ms: env.reminderIntervalMs });
}

/**
 * Annulation périodique des réservations `pending` jamais payées (P1-11). Activée par défaut
 * (PENDING_EXPIRY_INTERVAL_MS, 60 s) ; sans effet si PENDING_RESERVATION_TTL_MINUTES vaut 0.
 * Sans danger sur plusieurs instances : chaque annulation est une prise atomique.
 */
export function startPendingExpiryScheduler(): void {
  if (env.pendingExpiryIntervalMs <= 0 || env.pendingReservationTtlMinutes <= 0) return;

  const tick = async () => {
    try {
      await expirePendingReservations();
    } catch (err) {
      logger.error('reservations.expiry_run_failed', { error: String(err) });
    }
    try {
      await expirePendingPasses();
    } catch (err) {
      logger.error('pass.expiry_run_failed', { error: String(err) });
    }
  };

  scheduleJob('reservations.expiry_scheduler', env.pendingExpiryIntervalMs, tick, { runAtStart: true });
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
      const tokens = await purgeExpiredTokens();
      const retention = await applyRetention();
      const total =
        tokens.refresh_tokens +
        tokens.password_reset_tokens +
        tokens.email_verification_tokens +
        tokens.organization_invitations +
        retention.access_entries_deleted +
        retention.audit_logs_cleared +
        retention.legal_archive_kyc_cleared +
        retention.legal_archive_deleted +
        retention.no_show_photos_deleted;
      if (total > 0) logger.info('retention.run', { ...tokens, ...retention });
    } catch (err) {
      logger.error('retention.run_failed', { error: String(err) });
    }
  };

  scheduleJob('retention.scheduler', env.retentionIntervalMs, tick, { runAtStart: true });
  logger.info('retention.scheduler_enabled', { interval_ms: env.retentionIntervalMs });
}
