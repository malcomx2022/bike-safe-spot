import { prisma } from './prisma.js';
import { env, pushEnabled } from './env.js';
import { logger } from './logger.js';

export interface PushPayload {
  title: string;
  body: string;
  /** Path the notification opens when clicked (default '/'). */
  url?: string;
}

/** Under NODE_ENV=test, notifications are captured here (not sent) so tests can assert. */
export const sentPush: Array<{ userId: string; payload: PushPayload }> = [];

// Lazily-loaded web-push module + one-time VAPID configuration, so the dependency is
// only initialised when push is actually enabled.
let webpushReady: Promise<typeof import('web-push')> | null = null;
async function getWebPush() {
  if (!webpushReady) {
    webpushReady = (async () => {
      const webpush = (await import('web-push')).default;
      webpush.setVapidDetails(env.vapidSubject, env.vapidPublicKey, env.vapidPrivateKey);
      return webpush;
    })();
  }
  return webpushReady;
}

/**
 * Sends a Web Push notification to every registered device of a user. Captured (not sent)
 * under NODE_ENV=test; a no-op when VAPID isn't configured. Best-effort: failures are
 * logged, never thrown. Subscriptions the push service reports as gone (404/410) are pruned.
 */
export async function sendPushToUser(userId: string, payload: PushPayload): Promise<void> {
  if (env.nodeEnv === 'test') {
    sentPush.push({ userId, payload });
    return;
  }
  if (!pushEnabled()) return;

  const subs = await prisma.pushSubscription.findMany({ where: { userId } });
  if (subs.length === 0) return;

  const webpush = await getWebPush();
  const body = JSON.stringify(payload);

  await Promise.all(
    subs.map(async (sub) => {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          body,
        );
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) {
          // Endpoint is gone — drop the dead subscription.
          await prisma.pushSubscription.delete({ where: { id: sub.id } }).catch(() => undefined);
        } else {
          logger.error('push.send_failed', { userId, status: status ?? 'unknown' });
        }
      }
    }),
  );
}
