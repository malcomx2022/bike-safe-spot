import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { ApiError, tokenStore } from '@/lib/api';
import { AuthProvider, useAuth } from './useAuth';

const me = vi.fn();
const logout = vi.fn(async (_endpoint?: string) => undefined);
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    api: { ...actual.api, me: (...a: unknown[]) => me(...a), logout: (e?: string) => logout(e) },
  };
});
const pushSub = { endpoint: 'https://fcm.googleapis.com/fcm/send/appareil', unsubscribe: vi.fn(async () => true) };
const currentPush = vi.fn(async () => null as typeof pushSub | null);
vi.mock('@/hooks/usePushNotifications', () => ({ currentPushSubscription: () => currentPush() }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));

function Probe() {
  const { user, loading, signOut } = useAuth();
  return (
    <>
      <p>{loading ? 'chargement' : user ? `connecté ${user.email}` : 'anonyme'}</p>
      <button onClick={() => void signOut()}>sortir</button>
    </>
  );
}
const mount = () =>
  render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );

describe('AuthProvider — reprise de session', () => {
  beforeEach(() => {
    me.mockReset();
    tokenStore.set('jeton-test');
  });

  it('garde le jeton quand le réseau manque (application ouverte hors ligne)', async () => {
    me.mockRejectedValue(new TypeError('Failed to fetch'));
    mount();
    expect(await screen.findByText('anonyme')).toBeInTheDocument();
    expect(tokenStore.access).toBe('jeton-test');
  });

  it('lot Z — garde le jeton sur une erreur du serveur (503, 429) et reprend la session ensuite', async () => {
    me.mockRejectedValueOnce(new ApiError(503, 'Service indisponible')).mockResolvedValue({
      user: { id: 'u1', email: 'c@example.com', role: 'cyclist' },
      profile: null,
    });
    mount();
    expect(await screen.findByText('anonyme')).toBeInTheDocument();
    expect(tokenStore.access).toBe('jeton-test');
    // Retour du réseau (ou nouvel essai) : la session revient sans nouvelle connexion.
    window.dispatchEvent(new Event('online'));
    expect(await screen.findByText('connecté c@example.com')).toBeInTheDocument();
  });

  it('lot Z — un 429 ne déconnecte pas non plus', async () => {
    me.mockRejectedValue(new ApiError(429, 'Trop de requêtes'));
    mount();
    expect(await screen.findByText('anonyme')).toBeInTheDocument();
    expect(tokenStore.access).toBe('jeton-test');
  });

  it('efface le jeton quand le compte est suspendu (403)', async () => {
    me.mockRejectedValue(new ApiError(403, 'Compte suspendu'));
    mount();
    await waitFor(() => expect(tokenStore.access).toBeNull());
  });

  it('efface le jeton quand le serveur refuse la session', async () => {
    me.mockRejectedValue(new ApiError(401, 'Session expirée'));
    mount();
    await waitFor(() => expect(screen.getByText('anonyme')).toBeInTheDocument());
    expect(tokenStore.access).toBeNull();
  });
});

describe('AuthProvider — déconnexion (lot W)', () => {
  beforeEach(() => {
    me.mockReset().mockRejectedValue(new TypeError('Failed to fetch'));
    logout.mockClear();
    pushSub.unsubscribe.mockClear();
  });

  it('retire l’abonnement push de l’appareil, au serveur puis au navigateur', async () => {
    currentPush.mockResolvedValueOnce(pushSub);
    mount();
    await screen.findByText('anonyme');
    fireEvent.click(screen.getByText('sortir'));
    await waitFor(() => expect(pushSub.unsubscribe).toHaveBeenCalled());
    expect(logout).toHaveBeenCalledWith('https://fcm.googleapis.com/fcm/send/appareil');
  });

  it('sans abonnement push, la déconnexion part sans adresse', async () => {
    currentPush.mockResolvedValueOnce(null);
    mount();
    await screen.findByText('anonyme');
    fireEvent.click(screen.getByText('sortir'));
    await waitFor(() => expect(logout).toHaveBeenCalledWith(undefined));
  });
});
