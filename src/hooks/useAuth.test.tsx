import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { ApiError, tokenStore } from '@/lib/api';
import { AuthProvider, useAuth } from './useAuth';

const me = vi.fn();
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, api: { ...actual.api, me: (...a: unknown[]) => me(...a) } };
});
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));

function Probe() {
  const { user, loading } = useAuth();
  return <p>{loading ? 'chargement' : user ? `connecté ${user.email}` : 'anonyme'}</p>;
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

  it('efface le jeton quand le serveur refuse la session', async () => {
    me.mockRejectedValue(new ApiError(401, 'Session expirée'));
    mount();
    await waitFor(() => expect(screen.getByText('anonyme')).toBeInTheDocument());
    expect(tokenStore.access).toBeNull();
  });
});
