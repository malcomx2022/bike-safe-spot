import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { usePushNotifications } from './usePushNotifications';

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
