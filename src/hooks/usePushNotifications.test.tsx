import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { usePushNotifications, currentPushSubscription, resyncPushSubscription } from './usePushNotifications';

const subscribePush = vi.fn();
vi.mock('@/lib/api', () => ({
  api: {
    getPushPublicKey: async () => ({ key: 'AAAA' }),
    subscribePush: (...a: unknown[]) => subscribePush(...a),
    unsubscribePush: vi.fn(async () => undefined),
  },
}));

const subscription = () => ({
  endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
  toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'p', auth: 'a' } }),
  unsubscribe: vi.fn(async () => true),
});

let existing: ReturnType<typeof subscription> | null;
const pushManager = {
  getSubscription: vi.fn(async () => existing),
  subscribe: vi.fn(async () => {
    existing = subscription();
    return existing;
  }),
};

beforeEach(() => {
  existing = null;
  subscribePush.mockReset().mockResolvedValue({ ok: true });
  const registration = { pushManager };
  vi.stubGlobal('PushManager', function PushManager() {});
  vi.stubGlobal('Notification', { permission: 'granted', requestPermission: vi.fn(async () => 'granted') });
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { getRegistration: async () => registration, ready: Promise.resolve(registration) },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('usePushNotifications (lot U)', () => {
  it('un abonnement du navigateur inconnu du serveur n’est pas annoncé « activé »', async () => {
    existing = subscription();
    subscribePush.mockRejectedValueOnce(new Error('refusé'));
    const { result } = renderHook(() => usePushNotifications());
    await waitFor(() => expect(result.current.status).toBe('off'));
    expect(subscribePush).toHaveBeenCalledWith({
      endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
      keys: { p256dh: 'p', auth: 'a' },
    });
  });

  it('un abonnement réinscrit côté serveur est « activé »', async () => {
    existing = subscription();
    const { result } = renderHook(() => usePushNotifications());
    await waitFor(() => expect(result.current.status).toBe('on'));
  });

  it('activer : un enregistrement serveur refusé retire l’abonnement du navigateur', async () => {
    const { result } = renderHook(() => usePushNotifications());
    await waitFor(() => expect(result.current.status).toBe('off'));
    subscribePush.mockRejectedValueOnce(new Error('refusé'));
    await act(async () => {
      await expect(result.current.enable()).rejects.toThrow('refusé');
    });
    expect(existing?.unsubscribe).toHaveBeenCalled();
    expect(result.current.status).toBe('off');
  });
});

describe('abonnement de l’appareil (lot W)', () => {
  it('currentPushSubscription : l’abonnement existant, ou null sans push', async () => {
    expect(await currentPushSubscription()).toBeNull();
    existing = subscription();
    expect((await currentPushSubscription())?.endpoint).toBe('https://fcm.googleapis.com/fcm/send/abc');
    vi.stubGlobal('PushManager', undefined);
    // Sans API push dans le navigateur : jamais d'erreur, null.
    delete (window as { PushManager?: unknown }).PushManager;
    expect(await currentPushSubscription()).toBeNull();
  });

  it('resyncPushSubscription réinscrit l’abonnement existant, et ne fait rien sans abonnement', async () => {
    await resyncPushSubscription();
    expect(subscribePush).not.toHaveBeenCalled();
    existing = subscription();
    subscribePush.mockRejectedValueOnce(new Error('hors ligne'));
    await expect(resyncPushSubscription()).resolves.toBeUndefined();
    expect(subscribePush).toHaveBeenCalledWith({
      endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
      keys: { p256dh: 'p', auth: 'a' },
    });
  });
});
