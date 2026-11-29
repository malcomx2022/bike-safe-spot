import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PassDTO } from '@/lib/apiTypes';
import MyPasses from './MyPasses';

const listMyPasses = vi.fn();
const cancelPass = vi.fn();
const toast = vi.fn();
const auth = vi.hoisted(() => ({ user: { id: 'u1', email: 'c@example.com', role: 'cyclist' } as object | null }));

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: auth.user, userRole: 'cyclist', loading: false, signOut: vi.fn() }),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    api: {
      listMyPasses: (...a: unknown[]) => listMyPasses(...a),
      cancelPass: (...a: unknown[]) => cancelPass(...a),
    },
  };
});

const pass = (over: Partial<PassDTO> = {}): PassDTO => ({
  id: 'p1',
  status: 'active',
  auto_renew: true,
  starts_at: '2031-02-01T09:00:00.000Z',
  ends_at: '2031-03-01T09:00:00.000Z',
  created_at: '2031-02-01T09:00:00.000Z',
  plan: { code: 'monthly', name: 'Pass mensuel', duration_days: 30 },
  concierge_services: { id: 'c1', name: 'Abri Part-Dieu', address: '1 rue Test', city: 'Lyon' },
  last_period: { reservation_id: 'r1', status: 'confirmed', amount: 24.9 },
  ...over,
});

const renderPage = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/mon-pass']}>
        <Routes>
          <Route path="/mon-pass" element={<MyPasses />} />
          <Route path="/auth" element={<p>Page connexion</p>} />
          <Route path="/pass" element={<p>Page formules</p>} />
          <Route path="/reservation/:id/qr" element={<p>Page QR</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe('MyPasses', () => {
  beforeEach(() => {
    auth.user = { id: 'u1', email: 'c@example.com', role: 'cyclist' };
    toast.mockReset();
    listMyPasses.mockReset().mockResolvedValue([pass()]);
    cancelPass.mockReset();
  });

  it('redirige un visiteur non connecté vers la connexion', () => {
    auth.user = null;
    renderPage();
    expect(screen.getByText('Page connexion')).toBeInTheDocument();
    expect(listMyPasses).not.toHaveBeenCalled();
  });

  it('affiche le pass actif : site, prix, prochain prélèvement et accès au QR code', async () => {
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText('Abri Part-Dieu')).toBeInTheDocument();
    expect(screen.getByText('Actif')).toBeInTheDocument();
    expect(screen.getByText(/24,90\s€/)).toBeInTheDocument();
    expect(screen.getByText('Prochain prélèvement le 1 mars 2031.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Voir mon QR code' }));
    expect(await screen.findByText('Page QR')).toBeInTheDocument();
  });

  it('résilie en fin de période : le pass reste actif, sans nouveau prélèvement', async () => {
    cancelPass.mockResolvedValue(pass({ auto_renew: false }));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Résilier' }));
    expect(screen.getByText(/Vous gardez votre place jusqu'au 1 mars 2031/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Résilier' }));

    expect(cancelPass).toHaveBeenCalledWith('p1');
    expect(await screen.findByText(/reste réservée jusqu'au 1 mars 2031, sans nouveau prélèvement/)).toBeInTheDocument();
    // Déjà résilié : plus rien à résilier, mais l'accès demeure.
    expect(screen.queryByRole('button', { name: 'Résilier' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Voir mon QR code' })).toBeInTheDocument();
  });

  it('refus de résiliation : le message du serveur est affiché', async () => {
    const { ApiError } = await import('@/lib/api');
    cancelPass.mockRejectedValue(new ApiError(502, "La résiliation n'a pas pu être transmise à Stripe"));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Résilier' }));
    await user.click(screen.getByRole('button', { name: 'Résilier' }));
    await vi.waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({ description: "La résiliation n'a pas pu être transmise à Stripe" }),
      ),
    );
  });

  it('demande jamais payée : pas de QR code, annulation proposée', async () => {
    listMyPasses.mockResolvedValue([
      pass({ status: 'pending', starts_at: null, ends_at: null, last_period: null, created_at: '2020-01-01T00:00:00.000Z' }),
    ]);
    renderPage();

    expect(await screen.findByText('Paiement en attente')).toBeInTheDocument();
    expect(screen.getByText(/Le paiement n'a pas abouti/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Voir mon QR code' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Annuler la demande' })).toBeInTheDocument();
  });

  it('pass tout juste payé : attend l’activation, puis l’affiche', async () => {
    listMyPasses
      .mockResolvedValueOnce([
        pass({ status: 'pending', starts_at: null, ends_at: null, last_period: null, created_at: new Date().toISOString() }),
      ])
      .mockResolvedValue([pass()]);
    renderPage();

    expect(await screen.findByText(/Activation en cours/)).toBeInTheDocument();
    expect(await screen.findByText('Actif', {}, { timeout: 5000 })).toBeInTheDocument();
  });

  it('prélèvement échoué : le dit, sans accès à une nouvelle période', async () => {
    listMyPasses.mockResolvedValue([pass({ status: 'past_due' })]);
    renderPage();
    expect(await screen.findByText('Paiement échoué')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Voir mon QR code' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Résilier' })).toBeInTheDocument();
  });

  it('aucun pass en cours : renvoie vers les formules, les pass terminés restent listés', async () => {
    listMyPasses.mockResolvedValue([pass({ status: 'cancelled', auto_renew: false })]);
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText('Aucun pass en cours')).toBeInTheDocument();
    expect(screen.getByText('Pass terminés')).toBeInTheDocument();
    expect(screen.getByText('Terminé le 1 mars 2031.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Voir les formules' }));
    expect(await screen.findByText('Page formules')).toBeInTheDocument();
  });

  it('panne de chargement : ne se fait pas passer pour un compte sans pass', async () => {
    const { ApiError } = await import('@/lib/api');
    listMyPasses.mockRejectedValue(new ApiError(500, 'Erreur serveur'));
    renderPage();
    expect(await screen.findByText('Chargement impossible')).toBeInTheDocument();
    expect(screen.getByText('Erreur serveur')).toBeInTheDocument();
    expect(screen.queryByText('Aucun pass en cours')).toBeNull();
  });
});
