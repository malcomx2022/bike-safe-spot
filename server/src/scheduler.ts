import { creditNoShowRelets } from './noShow.js';
import { env } from './env.js';
import { logger } from './logger.js';
import { runPayouts, processPayout } from './payouts.js';
import { sendDueReminders } from './reminders.js';
import { sendOverstayReminders, writeOffPrescribedOverstays } from './overstay.js';
import { runPenaltyRecovery } from './penaltyRecovery.js';
import { expirePendingReservations } from './reservationExpiry.js';
import { expirePendingPasses } from './passes.js';
import { applyRetention, purgeExpiredTokens } from './retention.js';

/**
 * Optional in-process scheduler for periodic automatic payout runs. Enabled only
 * when PAYOUT_INTERVAL_MS > 0. Single-instance: for a multi-instance deployment,
 * drive `POST /api/payouts/run` from an external cron with a distributed lock
 * instead of this timer. Started from index.ts (never from the test app).
 */
export function startPayoutScheduler(): void {
  if (env.payoutIntervalMs <= 0) return;

  const tick = async () => {
    try {
      const created = await runPayouts();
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

  setInterval(tick, env.payoutIntervalMs).unref();
  logger.info('payouts.scheduler_enabled', { interval_ms: env.payoutIntervalMs });
}

/**
 * Optional in-process scheduler for periodic reservation-reminder emails. Enabled
 * only when REMINDER_INTERVAL_MS > 0. Single-instance: for a multi-instance
 * deployment, drive `POST /api/admin/reminders/run` from an external cron instead.
 */
export function startReminderScheduler(): void {
  if (env.reminderIntervalMs <= 0) return;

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
      if (writtenOff + penalties.invoiced + penalties.noticed > 0) {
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

  setInterval(tick, env.reminderIntervalMs).unref();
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

  setInterval(tick, env.pendingExpiryIntervalMs).unref();
  logger.info('reservations.expiry_scheduler_enabled', {
    interval_ms: env.pendingExpiryIntervalMs,
    ttl_minutes: env.pendingReservationTtlMinutes,
  });
}

/**
 * Purge de conservation (retention.ts), une fois par jour par défaut : jetons expirés, puis
 * durées de conservation si le déploiement les fixe. Mono-instance comme les autres tâches ;
 * en multi-instances, appeler POST /api/admin/retention/run depuis un cron externe. Les deux
 * opérations sont idempotentes (un double passage ne fait rien de plus).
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

  setInterval(tick, env.retentionIntervalMs).unref();
  logger.info('retention.scheduler_enabled', { interval_ms: env.retentionIntervalMs });
}
