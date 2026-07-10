import { env } from './env.js';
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
        // eslint-disable-next-line no-console
        console.log(`[payouts] scheduled run created ${created.length} batch(es)`);
      }
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[payouts] scheduled run failed', err);
    }
  };

  setInterval(tick, env.payoutIntervalMs).unref();
  // eslint-disable-next-line no-console
  console.log(`[payouts] scheduler enabled (every ${env.payoutIntervalMs} ms)`);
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
        // eslint-disable-next-line no-console
        console.log(`[reminders] sent ${sent} reminder(s)`);
      }
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[reminders] scheduled run failed', err);
    }
  };

  setInterval(tick, env.reminderIntervalMs).unref();
  // eslint-disable-next-line no-console
  console.log(`[reminders] scheduler enabled (every ${env.reminderIntervalMs} ms)`);
}
