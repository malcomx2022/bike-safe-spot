import { prisma } from './prisma.js';

/** Non-critical notification types a user can opt out of (security emails are never gated). */
export const NOTIFICATION_TYPES = [
  'reservation_reminder',
  'new_reservation',
  'payment_receipt',
  // Décision de modération sur une conciergerie (approbation ou refus) : la file
  // admin promettait au propriétaire qu'il serait notifié alors que rien ne
  // partait — ni email, ni push.
  'concierge_decision',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** Delivery channels a preference can apply to, controlled independently. */
export type NotificationChannel = 'email' | 'push';

function isKnownType(type: string): type is NotificationType {
  return (NOTIFICATION_TYPES as readonly string[]).includes(type);
}

/** True unless the user has explicitly disabled this notification on this channel (default on). */
export async function isNotificationEnabled(
  userId: string,
  type: NotificationType,
  channel: NotificationChannel = 'email',
): Promise<boolean> {
  const pref = await prisma.notificationPreference.findUnique({
    where: { userId_type_channel: { userId, type, channel } },
  });
  return pref ? pref.enabled : true;
}

/** Effective preferences for a user on one channel: every type with its flag (default true). */
export async function getPreferences(
  userId: string,
  channel: NotificationChannel = 'email',
): Promise<Record<NotificationType, boolean>> {
  const rows = await prisma.notificationPreference.findMany({ where: { userId, channel } });
  const map = Object.fromEntries(NOTIFICATION_TYPES.map((t) => [t, true])) as Record<NotificationType, boolean>;
  for (const r of rows) {
    if (isKnownType(r.type)) map[r.type] = r.enabled;
  }
  return map;
}

/** Upserts preference flags for one channel (ignores unknown types). Returns the effective set. */
export async function setPreferences(
  userId: string,
  prefs: Partial<Record<NotificationType, boolean>>,
  channel: NotificationChannel = 'email',
): Promise<Record<NotificationType, boolean>> {
  for (const [type, enabled] of Object.entries(prefs)) {
    if (!isKnownType(type) || typeof enabled !== 'boolean') continue;
    await prisma.notificationPreference.upsert({
      where: { userId_type_channel: { userId, type, channel } },
      create: { userId, type, channel, enabled },
      update: { enabled },
    });
  }
  return getPreferences(userId, channel);
}
