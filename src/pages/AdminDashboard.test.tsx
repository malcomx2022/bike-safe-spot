import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ApiError } from '@/lib/api';
import AdminDashboard from './AdminDashboard';

const adminStats = vi.fn();

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'a1', email: 'admin@example.com', role: 'admin' },
    userRole: 'admin',
    loading: false,
    signOut: vi.fn(),
  }),
}));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, api: { adminStats: (...a: unknown[]) => adminStats(...a) } };
});

const payload = (over: Record<string, number> = {}) => ({
  users: 42,
  concierges: 7,
  pending: 2,
  reservations: 120,
  revenue: 1234.5,
  commission: 185.18,
  open_disputes: 3,
  pending_payouts: 1,
  ...over,
});

const renderDashboard = () =>
  render(
    <MemoryRouter>
      <AdminDashboard />
    </MemoryRouter>,
  );

describe('AdminDashboard', () => {
  it('surfaces the three queues only the admin can clear', async () => {
    adminStats.mockResolvedValue(payload());
    renderDashboard();

    expect(await screen.findByText('Conciergeries à valider')).toBeInTheDocument();
    expect(screen.getByText('Litiges ouverts')).toBeInTheDocument();
    expect(screen.getByText('Reversements à traiter')).toBeInTheDocument();
  });

  it('formats money and states that refunds are excluded from commissions', async () => {
    adminStats.mockResolvedValue(payload());
    renderDashboard();

    expect(await screen.findByText(/1 234,50/)).toBeInTheDocument();
    expect(screen.getByText(/185,18/)).toBeInTheDocument();
    expect(screen.getByText('remboursements déduits')).toBeInTheDocument();
  });

  it('makes every card reachable, not just some of them', async () => {
    adminStats.mockResolvedValue(payload());
    renderDashboard();

    // Dans le contenu principal : la navigation porte aussi un lien (« Aller au contenu »).
    await screen.findByText(/1 234,50/);
    const cards = within(screen.getByRole('main')).getAllByRole('link');
    expect(cards).toHaveLength(9);
    for (const card of cards) expect(card).toHaveAttribute('tabindex', '0');
  });

  it('surfaces a load failure with a retry instead of showing zeros', async () => {
    adminStats.mockImplementation(() => Promise.reject(new ApiError(500, 'Serveur indisponible')));
    renderDashboard();

    expect(await screen.findByText('Serveur indisponible')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeInTheDocument();
    // Aucun compteur à zéro ne doit être présenté comme une valeur réelle.
    // (« Utilisateurs » ne conviendrait pas : c'est aussi une entrée du menu admin.)
    expect(screen.queryByText('À traiter')).not.toBeInTheDocument();
    expect(within(screen.getByRole('main')).queryByRole('link')).not.toBeInTheDocument();
  });
});
