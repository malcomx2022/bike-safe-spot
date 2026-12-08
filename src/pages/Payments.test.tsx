import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ApiError } from '@/lib/api';
import Payments from './Payments';

const listReservations = vi.fn();
const reservationCounts = vi.fn();

// Objet stable : la page recharge à chaque changement de `user`.
const auth = {
  user: { id: 'u1', email: 'c@example.com', role: 'cyclist' },
  userRole: 'cyclist',
  loading: false,
  signOut: vi.fn(),
};
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    api: {
      listReservations: (...a: unknown[]) => listReservations(...a),
      reservationCounts: (...a: unknown[]) => reservationCounts(...a),
    },
  };
});

const renderPage = () =>
  render(
    <MemoryRouter>
      <Payments />
    </MemoryRouter>,
  );

describe('Payments', () => {
  beforeEach(() => {
    listReservations.mockReset().mockResolvedValue([]);
    reservationCounts.mockReset().mockResolvedValue({ total: 0, by_status: {}, limit: 500 });
  });

  it('distingue une panne d’un compte sans paiement, et permet de réessayer', async () => {
    listReservations.mockRejectedValueOnce(new ApiError(500, 'Service indisponible'));
    renderPage();
    expect(await screen.findByText('Chargement impossible')).toBeInTheDocument();
    expect(screen.getByText('Service indisponible')).toBeInTheDocument();
    expect(screen.queryByText('Aucun paiement en attente.')).not.toBeInTheDocument();

    await userEvent.setup().click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByText('Aucun paiement en attente.')).toBeInTheDocument();
    // Deux chargements, chacun avec ses deux volets (à payer, historique).
    expect(listReservations).toHaveBeenCalledTimes(4);
  });

  it('lit « À payer » et l’historique comme deux volets filtrés par le serveur', async () => {
    renderPage();
    expect(await screen.findByText('Aucun paiement en attente.')).toBeInTheDocument();
    expect(listReservations).toHaveBeenCalledWith({ scope: 'mine', payment: 'due' });
    expect(listReservations).toHaveBeenCalledWith({ scope: 'mine', payment: 'history', limit: 50 });
    expect(reservationCounts).toHaveBeenCalledWith({ scope: 'mine', payment: 'history' });
  });

  it('pagine l’historique sur son total serveur, sans afficher de nombre tronqué', async () => {
    const settled = (id: string) => ({
      id,
      concierge_id: 'c1',
      start_date: '2026-11-01T10:00:00.000Z',
      end_date: '2026-11-01T12:00:00.000Z',
      status: 'completed',
      payment_status: 'paid',
      total_amount: 4,
      concierge_services: { name: `Site ${id}` },
    });
    listReservations.mockImplementation(async (p: { payment: string; offset?: number }) => {
      if (p.payment === 'due') return [];
      return p.offset ? [settled('r2')] : [settled('r1')];
    });
    reservationCounts.mockResolvedValue({ total: 2, by_status: { completed: 2 }, limit: 500 });
    renderPage();

    expect(await screen.findByText('Site r1')).toBeInTheDocument();
    expect(screen.getByText(/1 réservations réglées affichées sur 2/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Historique' })).toBeInTheDocument();

    await userEvent.setup().click(screen.getByRole('button', { name: 'Afficher les paiements plus anciens' }));
    expect(await screen.findByText('Site r2')).toBeInTheDocument();
    expect(listReservations).toHaveBeenLastCalledWith({ scope: 'mine', payment: 'history', limit: 50, offset: 1 });
    expect(screen.queryByRole('button', { name: 'Afficher les paiements plus anciens' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Historique (2)' })).toBeInTheDocument();
  });

  it('lot U : le reçu reste proposé après un remboursement partiel, plus après un total', async () => {
    const row = (id: string, payment_status: string) => ({
      id,
      concierge_id: 'c1',
      start_date: '2026-11-01T10:00:00.000Z',
      end_date: '2026-11-01T12:00:00.000Z',
      status: 'cancelled',
      payment_status,
      total_amount: 4,
      concierge_services: { name: `Site ${id}` },
    });
    listReservations.mockImplementation(async (p: { payment: string }) =>
      p.payment === 'due' ? [] : [row('partiel', 'partially_refunded'), row('total', 'refunded')],
    );
    reservationCounts.mockResolvedValue({ total: 2, by_status: { cancelled: 2 }, limit: 500 });
    renderPage();
    expect(await screen.findByText('Site partiel')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Reçu' })).toHaveLength(1);
  });

  it('lot Z — une réservation remboursée en partie affiche le net payé, pas le montant initial', async () => {
    listReservations.mockImplementation(async (p: { payment: string }) =>
      p.payment === 'due'
        ? []
        : [{
            id: 'partiel', start_date: '2026-11-01T10:00:00.000Z', end_date: '2026-11-01T12:00:00.000Z',
            status: 'cancelled', payment_status: 'partially_refunded', total_amount: 12, acquired_amount: 3.6,
            concierge_services: { name: 'Site partiel' },
          }],
    );
    reservationCounts.mockResolvedValue({ total: 1, by_status: { cancelled: 1 }, limit: 500 });
    renderPage();
    expect(await screen.findByText(/Payé 3,60\s€ \(réglé 12,00\s€, remboursé 8,40\s€\)/)).toBeInTheDocument();
    expect(screen.queryByText(/Montant réglé : 12,00/)).not.toBeInTheDocument();
  });
});
