import { prisma } from './prisma.js';
import { env } from './env.js';
import { sendEmail, reservationReminderEmailHtml } from './email.js';
import { sendPushToUser } from './push.js';
import { isNotificationEnabled } from './notifications.js';

function fmtDate(d: Date): string {
  return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'short' }).format(d);
}

/**
 * Sends a one-time "upcoming reservation" reminder to the cyclist for every active
 * reservation starting within the lead window and not yet reminded. Each reservation
 * is atomically claimed (reminder_sent_at set) before the email is sent, so overlapping
 * runs never double-send. Best-effort: email failures don't roll back the claim.
 * Returns the number of reminders sent.
 */
export async function sendDueReminders(now: Date = new Date()): Promise<number> {
  const horizon = new Date(now.getTime() + env.reminderLeadHours * 60 * 60 * 1000);

  const due = await prisma.reservation.findMany({
    where: {
      reminderSentAt: null,
      status: { in: ['pending', 'confirmed'] },
      startDate: { gt: now, lte: horizon },
    },
    include: { concierge: true, cyclist: { include: { profile: true } } },
  });

  let sent = 0;
  for (const r of due) {
    // Atomic claim: only the run that flips reminderSentAt from null proceeds.
    const claim = await prisma.reservation.updateMany({
      where: { id: r.id, reminderSentAt: null },
      data: { reminderSentAt: new Date() },
    });
    if (claim.count === 0) continue;

    // Respect the cyclist's per-channel opt-out (the reservation is still marked handled).
    const [emailOn, pushOn] = await Promise.all([
      isNotificationEnabled(r.cyclistId, 'reservation_reminder', 'email'),
      isNotificationEnabled(r.cyclistId, 'reservation_reminder', 'push'),
    ]);
    if (!emailOn && !pushOn) continue;

    const email = r.cyclist?.profile?.email;
    if (email && emailOn) {
      await sendEmail({
        to: email,
        subject: `Rappel — votre réservation à ${r.concierge.name}`,
        html: reservationReminderEmailHtml({
          customerName: r.cyclist?.profile?.fullName ?? '',
          conciergeName: r.concierge.name,
          start: fmtDate(r.startDate),
          end: fmtDate(r.endDate),
        }),
      });
    }

    // Push to the cyclist's registered devices (no-op if none / push disabled).
    if (pushOn) {
      await sendPushToUser(r.cyclistId, {
        title: 'Rappel de réservation',
        body: `Votre réservation à ${r.concierge.name} commence le ${fmtDate(r.startDate)}.`,
        url: '/reservations',
      });
    }
    sent += 1;
  }
  return sent;
}
