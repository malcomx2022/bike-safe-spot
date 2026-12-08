import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';

// The push service worker only exists in production builds (vite-plugin-pwa doesn't
// register one in `vite dev`), and push requires a secure context.
function browserSupportsPush(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

/** Converts a base64url VAPID key to the Uint8Array the PushManager expects. */
function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const normalized = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(normalized);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

function subscriptionBody(sub: PushSubscription) {
  const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  return { endpoint: json.endpoint, keys: json.keys };
}

/**
 * Lot W : abonnement push de cet appareil, s'il existe (sans demander de permission).
 * Jamais d'erreur : un navigateur sans push ou sans service worker répond `null`.
 */
export async function currentPushSubscription(): Promise<PushSubscription | null> {
  if (!browserSupportsPush()) return null;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    return (await registration?.pushManager.getSubscription()) ?? null;
  } catch {
    return null;
  }
}

/**
 * Lot W : un changement de mot de passe retire les abonnements push du compte (avec ses
 * sessions). L'appareil qui vient de le faire réinscrit le sien, sans rien demander.
 */
export async function resyncPushSubscription(): Promise<void> {
  const sub = await currentPushSubscription();
  if (sub) await api.subscribePush(subscriptionBody(sub)).catch(() => undefined);
}

type PushStatus = 'loading' | 'unsupported' | 'unavailable' | 'blocked' | 'off' | 'on';

/**
 * Manages the current device's Web Push subscription for reservation reminders.
 * `unsupported` = browser lacks the APIs; `unavailable` = server has no VAPID key or no
 * service worker is registered (e.g. dev build); `blocked` = permission denied.
 */
export function usePushNotifications() {
  const [status, setStatus] = useState<PushStatus>('loading');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!browserSupportsPush()) {
      setStatus('unsupported');
      return;
    }
    // Push needs both a server VAPID key and a registered service worker.
    const [{ key }, registration] = await Promise.all([
      api.getPushPublicKey().catch(() => ({ key: '' })),
      navigator.serviceWorker.getRegistration(),
    ]);
    if (!key || !registration) {
      setStatus('unavailable');
      return;
    }
    if (Notification.permission === 'denied') {
      setStatus('blocked');
      return;
    }
    const existing = await registration.pushManager.getSubscription();
    if (!existing) {
      setStatus('off');
      return;
    }
    // Lot U : l'abonnement du navigateur ne prouve pas que le serveur le connaît (envoi
    // échoué, autre compte sur l'appareil, abonnement retiré côté serveur). On le réinscrit
    // pour ce compte (le serveur l'enregistre par `upsert`) ; refusé, l'état reste « off ».
    try {
      await api.subscribePush(subscriptionBody(existing));
      setStatus('on');
    } catch {
      setStatus('off');
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const enable = useCallback(async () => {
    setBusy(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setStatus(permission === 'denied' ? 'blocked' : 'off');
        return;
      }
      const [{ key }, registration] = await Promise.all([
        api.getPushPublicKey(),
        navigator.serviceWorker.ready,
      ]);
      if (!key) {
        setStatus('unavailable');
        return;
      }
      const sub = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(key) as BufferSource,
      });
      try {
        await api.subscribePush(subscriptionBody(sub));
      } catch (err) {
        // Lot U : sans enregistrement serveur, aucune notification ne partira — on ne laisse
        // pas un abonnement du navigateur faire croire le contraire.
        await sub.unsubscribe().catch(() => undefined);
        setStatus('off');
        throw err;
      }
      setStatus('on');
    } finally {
      setBusy(false);
    }
  }, []);

  const disable = useCallback(async () => {
    setBusy(true);
    try {
      const registration = await navigator.serviceWorker.ready;
      const sub = await registration.pushManager.getSubscription();
      if (sub) {
        await api.unsubscribePush(sub.endpoint).catch(() => undefined);
        await sub.unsubscribe().catch(() => undefined);
      }
      setStatus('off');
    } finally {
      setBusy(false);
    }
  }, []);

  return { status, busy, enable, disable };
}
