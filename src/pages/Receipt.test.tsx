import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { ReservationDTO } from '@/lib/apiTypes';
import { ApiError } from '@/lib/api';
import Receipt from './Receipt';

const getReservation = vi.fn();

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'u1', email: 'c@example.com', role: 'cyclist' }, loading: false, userRole: 'cyclist', signOut: vi.fn() }),
}));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, api: { getReservation: (...args: unknown[]) => getReservation(...args), downloadReceipt: vi.fn() } };
});

const reservation = (over: Partial<ReservationDTO> = {}): ReservationDTO =>
  ({
    id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    cyclist_id: 'u1',
    concierge_id: 'c1',
    start_date: '2031-01-01T10:00:00.000Z',
    end_date: '2031-01-01T12:00:00.000Z',
    total_amount: 4,
    status: 'confirmed',
    payment_status: 'paid',
    payment_intent_id: null,
    special_requests: null,
    created_at: '2030-12-01T09:00:00.000Z',
    updated_at: '2030-12-01T09:00:00.000Z',
    concierge_services: { id: 'c1', name: 'Conciergerie du Parc', address: '12 rue des Lilas', city: 'Lyon' },
    ...over,
  }) as ReservationDTO;

const renderReceipt = () =>
  render(
    <MemoryRouter initialEntries={['/receipt/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee']}>
      <Routes>
        <Route path="/receipt/:id" element={<Receipt />} />
      </Routes>
    </MemoryRouter>,
  );

describe('Receipt', () => {
  // Pas de mockReset ici : chaque test pose sa propre implémentation, et un
  // reset entre deux tests fait remonter le rejet du test d'erreur comme
  // échec non géré (vitest 4).
  it('shows the paid total without any platform commission breakdown', async () => {
    getReservation.mockResolvedValue(reservation());
    renderReceipt();

    expect(await screen.findByText('Total payé')).toBeInTheDocument();
    // La commission réelle n'est pas lisible par un cycliste : elle ne doit pas
    // être recalculée ni affichée sur son reçu.
    expect(screen.queryByText(/Commission/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Revers[ée]/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/15\s*%/)).not.toBeInTheDocument();
  });

  it('keeps the receipt of a partially refunded reservation (late cancellation)', async () => {
    getReservation.mockResolvedValue(reservation({ payment_status: 'partially_refunded', status: 'cancelled' }));
    renderReceipt();

    expect(await screen.findByText('Total payé')).toBeInTheDocument();
    expect(screen.getByText(/Partiellement remboursé/)).toBeInTheDocument();
  });

  it('lot Z — remboursée en partie : le total payé est le net, le remboursement est détaillé', async () => {
    getReservation.mockResolvedValue(
      reservation({ total_amount: 12, payment_status: 'partially_refunded', status: 'cancelled', acquired_amount: 3.6 }),
    );
    renderReceipt();

    expect(await screen.findByText('Total payé (après remboursement)')).toBeInTheDocument();
    expect(screen.getByText(/−8,40\s€/)).toBeInTheDocument();
    expect(screen.getByText(/^3,60\s€$/)).toBeInTheDocument();
    expect(screen.queryByText('Total payé')).not.toBeInTheDocument();
  });

  it('refuses to present a receipt for an unpaid reservation', async () => {
    getReservation.mockResolvedValue(reservation({ payment_status: 'pending', status: 'pending' }));
    renderReceipt();

    expect(await screen.findByText('Réservation à régler')).toBeInTheDocument();
    expect(screen.queryByText('Total payé')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Payer ma réservation/ })).toBeInTheDocument();
  });

  it('surfaces the API error instead of hanging on "Chargement…"', async () => {
    getReservation.mockImplementation(() => Promise.reject(new ApiError(403, 'Accès refusé')));
    renderReceipt();

    expect(await screen.findByText('Reçu indisponible')).toBeInTheDocument();
    expect(screen.getByText('Accès refusé')).toBeInTheDocument();
  });

  it('propose de réessayer après une panne passagère, pas après un refus (Lot O)', async () => {
    getReservation
      .mockImplementationOnce(() => Promise.reject(new ApiError(503, 'Service indisponible')))
      .mockImplementation(() => Promise.resolve(reservation({ payment_status: 'paid' })));
    const before = getReservation.mock.calls.length;
    renderReceipt();

    expect(await screen.findByText('Service indisponible')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByText('Total payé')).toBeInTheDocument();
    expect(getReservation.mock.calls.length - before).toBe(2);
  });

  it("n'offre pas de « Réessayer » sur un accès refusé", async () => {
    getReservation.mockImplementation(() => Promise.reject(new ApiError(403, 'Accès refusé')));
    renderReceipt();
    await screen.findByText('Accès refusé');
    expect(screen.queryByRole('button', { name: 'Réessayer' })).not.toBeInTheDocument();
  });
});
