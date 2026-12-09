import { prisma } from './prisma.js';
import { env, pushEnabled } from './env.js';
import { logger } from './logger.js';

export interface PushPayload {
  title: string;
  body: string;
  /** Path the notification opens when clicked (default '/'). */
  url?: string;
}

/**
 * Lot G (G1) : services de notification des navigateurs. Une inscription ne peut désigner
 * qu'une adresse https de l'un d'eux — sinon le serveur enverrait des requêtes signées vers
 * n'importe quelle adresse (réseau interne, métadonnées du cloud, cible d'amplification).
 */
export const PUSH_SERVICE_HOSTS = [
  'fcm.googleapis.com', // Chrome, Edge (Android), Opera
  'android.googleapis.com',
  'updates.push.services.mozilla.com', // Firefox
  'push.services.mozilla.com',
  'push.apple.com', // Safari (web.push.apple.com)
  'notify.windows.com', // Edge (Windows)
] as const;

/** Appareils inscrits au plus par compte : au-delà, les plus anciens sont retirés. */
export const MAX_PUSH_SUBSCRIPTIONS_PER_USER = 10;

export function isAllowedPushEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.port !== '' || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  return PUSH_SERVICE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

/** Under NODE_ENV=test, notifications are captured here (not sent) so tests can assert. */
export const sentPush: Array<{ userId: string; payload: PushPayload }> = [];

// Lazily-loaded web-push module + one-time VAPID configuration, so the dependency is
// only initialised when push is actually enabled.
/** Lot AE (E4) : délai maximal d'un envoi Web Push. */
export const PUSH_TIMEOUT_MS = 10_000;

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
 * Renvoie le nombre d'appareils atteints et en échec (test de la page Intégrations) ; une
 * notification capturée en test n'est comptée nulle part.
 */
export async function sendPushToUser(userId: string, payload: PushPayload): Promise<{ sent: number; failed: number }> {
  const counts = { sent: 0, failed: 0 };
  if (env.nodeEnv === 'test') {
    sentPush.push({ userId, payload });
    return counts;
  }
  if (!pushEnabled()) return counts;

  // Une inscription antérieure au lot G vers une adresse non autorisée n'est jamais appelée.
  const subs = (await prisma.pushSubscription.findMany({ where: { userId } })).filter((s) =>
    isAllowedPushEndpoint(s.endpoint),
  );
  if (subs.length === 0) return counts;

  const webpush = await getWebPush();
  const body = JSON.stringify(payload);

  await Promise.all(
    subs.map(async (sub) => {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          body,
          // Lot AE (E4) : un service de notification muet ne bloque pas la tâche des rappels.
          { timeout: PUSH_TIMEOUT_MS },
        );
        counts.sent += 1;
      } catch (err) {
        counts.failed += 1;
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
  return counts;
}
