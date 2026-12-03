import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { CommissionDTO } from '@/lib/apiTypes';
import { ApiError } from '@/lib/api';
import AdminPayouts from './AdminPayouts';

const listCommissions = vi.fn();
const listPayouts = vi.fn();

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'a1', email: 'admin@example.com', role: 'admin' },
    userRole: 'admin',
    loading: false,
    signOut: vi.fn(),
  }),
}));
// Aucune pénalité par défaut : la carte hôte reste alors absente.
const listPenalties = vi.fn().mockResolvedValue([]);
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    api: {
      listCommissions: (...a: unknown[]) => listCommissions(...a),
      listPayouts: (...a: unknown[]) => listPayouts(...a),
      listPenalties: (...a: unknown[]) => listPenalties(...a),
    },
  };
});

const commission = (over: Partial<CommissionDTO> = {}): CommissionDTO =>
  ({
    id: 'c1',
    reservation_id: '1c1726cf-0000-4000-8000-000000000001',
    owner_id: 'o1',
    commission_amount: 2,
    platform_amount: 2,
    owner_payout_amount: 8,
    commission_rate: 0.2,
    fixed_fee: 0,
    status: 'pending',
    paid_at: null,
    payout_id: null,
    created_at: '2031-01-02T09:00:00.000Z',
    owner_profile: { id: 'o1', full_name: 'Alice Propriétaire', email: 'alice@example.com' },
    reservations: { concierge_services: { name: 'Conciergerie A' } },
    ...over,
  }) as CommissionDTO;

const renderPage = () =>
  render(
    <MemoryRouter>
      <AdminPayouts />
    </MemoryRouter>,
  );

// La page affiche un écran de chargement plein avant les onglets : il faut les
// attendre plutôt que de les chercher immédiatement.
const openTab = async (name: RegExp) =>
  userEvent.click(await screen.findByRole('tab', { name }));

describe('AdminPayouts', () => {
  beforeEach(() => {
    listPayouts.mockResolvedValue([]);
  });

  it('ne propose aucun bouton de paiement hors des lots', async () => {
    listCommissions.mockResolvedValue([commission()]);
    renderPage();

    await openTab(/Commissions dues/);
    expect(await screen.findByText('Alice Propriétaire')).toBeInTheDocument();

    // Ces boutons basculaient le statut sans émettre de virement et faisaient
    // échouer le lot correspondant.
    expect(screen.queryByRole('button', { name: /Marquer comme payé/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Payer tout/i })).not.toBeInTheDocument();
    expect(screen.getByText(/Le versement se fait depuis l'onglet/i)).toBeInTheDocument();
  });

  it('exclut les commissions remboursées des revenus plateforme', async () => {
    listCommissions.mockResolvedValue([
      commission({ id: 'c1', platform_amount: 2 }),
      commission({ id: 'c2', platform_amount: 5, status: 'refunded' }),
    ]);
    renderPage();

    // 2 € seulement : la ligne remboursée ne compte pas, comme sur /admin/stats.
    const card = (await screen.findByText('Revenus plateforme')).closest('.rounded-lg')!;
    expect(within(card as HTMLElement).getByText(/2,00/)).toBeInTheDocument();
  });

  it('dit combien de commissions remboursées sont exclues du total', async () => {
    listCommissions.mockResolvedValue([
      commission({ id: 'c1' }),
      commission({ id: 'c2', status: 'refunded' }),
    ]);
    renderPage();

    // Une commission remboursée n'apparaît dans aucun onglet : sans cette mention,
    // elle sortait du total sans que rien ne l'explique.
    expect(await screen.findByText(/1 commission remboursée exclue/)).toBeInTheDocument();
  });

  it('signale qu’une commission est déjà regroupée dans un lot', async () => {
    listCommissions.mockResolvedValue([commission({ payout_reference: 'PO-ABCD1234' })]);
    renderPage();

    await openTab(/Commissions dues/);
    expect(await screen.findByText('Lot PO-ABCD1234')).toBeInTheDocument();
  });

  it('distingue un échec de chargement d’un solde nul', async () => {
    listCommissions.mockRejectedValue(new ApiError(503, 'Service indisponible'));
    renderPage();

    expect(await screen.findByText(/Service indisponible/)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Réessayer/i }).length).toBeGreaterThan(0);
  });
});
