import { env } from './env.js';
import { logger } from './logger.js';
import { runPayouts, processPayout } from './payouts.js';
import { sendDueReminders } from './reminders.js';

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
  };

  setInterval(tick, env.reminderIntervalMs).unref();
  logger.info('reminders.scheduler_enabled', { interval_ms: env.reminderIntervalMs });
}
