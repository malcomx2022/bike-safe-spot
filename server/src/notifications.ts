import { prisma } from './prisma.js';

/** Non-critical notification types a user can opt out of (security emails are never gated). */
export const NOTIFICATION_TYPES = ['reservation_reminder', 'new_reservation', 'payment_receipt'] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

function isKnownType(type: string): type is NotificationType {
  return (NOTIFICATION_TYPES as readonly string[]).includes(type);
}

/** True unless the user has explicitly disabled this notification (default on). */
export async function isNotificationEnabled(userId: string, type: NotificationType): Promise<boolean> {
  const pref = await prisma.notificationPreference.findUnique({
    where: { userId_type: { userId, type } },
  });
  return pref ? pref.enabled : true;
}

/** Effective preferences for a user: every known type with its enabled flag (default true). */
export async function getPreferences(userId: string): Promise<Record<NotificationType, boolean>> {
  const rows = await prisma.notificationPreference.findMany({ where: { userId } });
  const map = Object.fromEntries(NOTIFICATION_TYPES.map((t) => [t, true])) as Record<NotificationType, boolean>;
  for (const r of rows) {
    if (isKnownType(r.type)) map[r.type] = r.enabled;
  }
  return map;
}

/** Upserts the given preference flags (ignores unknown types). Returns the full effective set. */
export async function setPreferences(
  userId: string,
  prefs: Partial<Record<NotificationType, boolean>>,
): Promise<Record<NotificationType, boolean>> {
  for (const [type, enabled] of Object.entries(prefs)) {
    if (!isKnownType(type) || typeof enabled !== 'boolean') continue;
    await prisma.notificationPreference.upsert({
      where: { userId_type: { userId, type } },
      create: { userId, type, enabled },
      update: { enabled },
    });
  }
  return getPreferences(userId);
}
