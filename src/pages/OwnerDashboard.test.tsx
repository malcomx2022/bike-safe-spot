import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ConciergeDTO, OwnerStats } from '@/lib/apiTypes';
import { ApiError } from '@/lib/api';
import OwnerDashboard from './OwnerDashboard';

const ownerStats = vi.fn();
const listMyConcierges = vi.fn();

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'o1', email: 'owner@example.com', role: 'owner' },
    userRole: 'owner',
    loading: false,
    signOut: vi.fn(),
  }),
}));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    api: {
      ownerStats: (...a: unknown[]) => ownerStats(...a),
      listMyConcierges: (...a: unknown[]) => listMyConcierges(...a),
    },
  };
});

const stats = (over: Partial<OwnerStats> = {}): OwnerStats =>
  ({
    months: 6,
    monthly: [],
    reservations_by_status: { pending: 4, confirmed: 2, in_progress: 1, completed: 9 },
    per_concierge: [],
    upcoming_count: 3,
    next_reservations: [],
    totals: {
      concierges: 2,
      reservations_total: 16,
      gmv: 400,
      net_earned: 340,
      paid_out: 200,
      refunded: 0,
    },
    // Le solde dû ne dépend plus de la fenêtre : il vit hors de `totals`.
    balance: { pending_payout: 140 },
    ...over,
  }) as OwnerStats;

const concierge = (over: Partial<ConciergeDTO> = {}) =>
  ({ id: 'c1', name: 'Conciergerie A', approval_status: 'approved', is_active: true, ...over }) as ConciergeDTO;

const renderDashboard = () =>
  render(
    <MemoryRouter>
      <OwnerDashboard />
    </MemoryRouter>,
  );

describe('OwnerDashboard', () => {
  it('shows the server-computed net revenue and what is left to pay out', async () => {
    ownerStats.mockResolvedValue(stats());
    listMyConcierges.mockResolvedValue([concierge(), concierge({ id: 'c2' })]);
    renderDashboard();

    // 340 € vient de `totals.net_earned`, pas d'un total × 0,85 calculé ici.
    expect(await screen.findByText(/340,00/)).toBeInTheDocument();
    expect(screen.getByText(/140,00.*restant à verser/)).toBeInTheDocument();
    expect(screen.queryByText(/85\s*%/)).not.toBeInTheDocument();
  });

  it('counts the arrivals and departures to handle, not the unpaid reservations', async () => {
    ownerStats.mockResolvedValue(stats());
    listMyConcierges.mockResolvedValue([concierge()]);
    renderDashboard();

    // confirmed (2) + in_progress (1) = 3, et surtout pas pending (4).
    const card = (await screen.findByText('Arrivées et départs à traiter')).closest('div');
    expect(card?.textContent).toContain('3');
  });

  it('warns when a concierge is still awaiting approval', async () => {
    ownerStats.mockResolvedValue(stats());
    listMyConcierges.mockResolvedValue([concierge(), concierge({ id: 'c2', approval_status: 'pending' })]);
    renderDashboard();

    expect(await screen.findByText(/1 conciergerie en attente de validation/)).toBeInTheDocument();
  });

  it('invites a brand-new owner to create their first concierge', async () => {
    ownerStats.mockResolvedValue(stats({ totals: { ...stats().totals, concierges: 0 } }));
    listMyConcierges.mockResolvedValue([]);
    renderDashboard();

    expect(await screen.findByText('Aucune conciergerie')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Créer ma conciergerie/ })).toBeInTheDocument();
  });

  it('surfaces a load failure with a retry instead of showing zeros', async () => {
    ownerStats.mockImplementation(() => Promise.reject(new ApiError(500, 'Serveur indisponible')));
    listMyConcierges.mockResolvedValue([]);
    renderDashboard();

    expect(await screen.findByText('Serveur indisponible')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeInTheDocument();
  });
});
