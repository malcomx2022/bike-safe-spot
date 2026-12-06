import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { ConciergeDTO, ReservationDTO } from '@/lib/apiTypes';
import { ApiError } from '@/lib/api';
import OwnerConciergeDetail from './OwnerConciergeDetail';

const getConcierge = vi.fn();
const listReservations = vi.fn();
const getAvailability = vi.fn();
const reservationCounts = vi.fn();
const resubmitConcierge = vi.fn();

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'o1', email: 'owner@example.com', role: 'owner' },
    userRole: 'owner',
    loading: false,
    signOut: vi.fn(),
  }),
}));
vi.mock('@/components/CapacityManager', () => ({ default: () => null }));
vi.mock('@/components/CapacityBlocks', () => ({ default: () => null }));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    api: {
      getConcierge: (...a: unknown[]) => getConcierge(...a),
      listReservations: (...a: unknown[]) => listReservations(...a),
      getAvailability: (...a: unknown[]) => getAvailability(...a),
      reservationCounts: (...a: unknown[]) => reservationCounts(...a),
      resubmitConcierge: (...a: unknown[]) => resubmitConcierge(...a),
    },
  };
});

const concierge = (over: Partial<ConciergeDTO> = {}): ConciergeDTO =>
  ({
    id: 'cs1',
    name: 'Conciergerie A',
    address: '1 rue A',
    city: 'Lyon',
    postal_code: '69001',
    description: null,
    capacity: 2,
    available_capacity: 2,
    approval_status: 'approved',
    rejection_reason: null,
    hourly_rate: 3,
    daily_rate: 20,
    amenities: [],
    is_active: true,
    ...over,
  }) as ConciergeDTO;

const reservation = (over: Partial<ReservationDTO> = {}): ReservationDTO =>
  ({
    id: 'r1',
    cyclist_id: 'c1',
    concierge_id: 'cs1',
    start_date: '2031-01-01T10:00:00.000Z',
    end_date: '2031-01-01T12:00:00.000Z',
    total_amount: 6,
    status: 'confirmed',
    payment_status: 'paid',
    created_at: '2030-12-01T09:00:00.000Z',
    updated_at: '2030-12-01T09:00:00.000Z',
    profiles: { id: 'c1', email: 'jean@example.com', full_name: 'Jean Cycliste', phone: null },
    ...over,
  }) as ReservationDTO;

const setup = (
  reservations: ReservationDTO[],
  c: ConciergeDTO = concierge(),
  availability: Record<string, number> | null = { capacity: 2, booked: 1, blocked: 0, available: 1 },
) => {
  getConcierge.mockResolvedValue(c);
  // Le serveur filtre par statut ; les totaux viennent de `/reservations/counts`.
  listReservations.mockImplementation((p: { status?: string }) =>
    Promise.resolve(p.status ? reservations.filter((r) => p.status!.split(',').includes(r.status)) : reservations),
  );
  const byStatus: Record<string, number> = {};
  for (const r of reservations) byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
  reservationCounts.mockResolvedValue({ total: reservations.length, by_status: byStatus, limit: 500 });
  getAvailability.mockResolvedValue(availability);
  return render(
    <MemoryRouter initialEntries={['/owner/concierge/cs1']}>
      <Routes>
        <Route path="/owner/concierge/:id" element={<OwnerConciergeDetail />} />
      </Routes>
    </MemoryRouter>,
  );
};

describe('OwnerConciergeDetail', () => {
  it('asks the server for this concierge only', async () => {
    setup([reservation()]);
    await screen.findByText('Conciergerie A');
    expect(listReservations).toHaveBeenCalledWith({ scope: 'owner', conciergeId: 'cs1', status: 'pending,confirmed,in_progress' });
    expect(listReservations).toHaveBeenCalledWith({ scope: 'owner', conciergeId: 'cs1', status: 'completed,cancelled' });
    expect(reservationCounts).toHaveBeenCalledWith({ scope: 'owner', conciergeId: 'cs1' });
  });

  it('reports the occupancy the server computes, never above 100%', async () => {
    // 6 réservations à venir sur une capacité de 2 : l'ancien calcul affichait 300 %.
    const many = Array.from({ length: 6 }, (_, i) => reservation({ id: `r${i}` }));
    setup(many);

    expect(await screen.findByText('50%')).toBeInTheDocument();
    expect(screen.getByText(/1 réservée.*sur 2 places/)).toBeInTheDocument();
    expect(screen.queryByText('300%')).not.toBeInTheDocument();
  });

  it('gives reservations in progress a tab of their own', async () => {
    const user = userEvent.setup();
    setup([reservation({ id: 'r2', status: 'in_progress' })]);

    // Ni « à venir », ni « historique » : elles disparaissaient totalement.
    expect(await screen.findByRole('tab', { name: /En cours \(1\)/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /À venir \(0\)/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Historique \(0\)/ })).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /En cours \(1\)/ }));
    expect(await screen.findByText('Jean Cycliste')).toBeInTheDocument();
    // Et son statut est nommé correctement, pas « En attente ».
    expect(screen.getByText('En cours')).toBeInTheDocument();
  });

  it('shows the same state badge as the list, with the rejection reason', async () => {
    setup([], concierge({ approval_status: 'rejected', rejection_reason: 'Photos illisibles' }));

    expect(await screen.findByText('Refusée')).toBeInTheDocument();
    expect(screen.getByText('Photos illisibles')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Soumettre à nouveau/ })).toBeInTheDocument();
    expect(screen.queryByText('Approuvée')).not.toBeInTheDocument();
  });

  it('keeps the owner on the page when loading fails', async () => {
    getConcierge.mockImplementation(() => Promise.reject(new ApiError(500, 'Serveur indisponible')));
    listReservations.mockResolvedValue([]);
    getAvailability.mockResolvedValue(null);
    render(
      <MemoryRouter initialEntries={['/owner/concierge/cs1']}>
        <Routes>
          <Route path="/owner/concierge/:id" element={<OwnerConciergeDetail />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Serveur indisponible')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeInTheDocument();
  });

  it('lit les totaux sur le serveur, pas sur la liste plafonnée (Lot H)', async () => {
    const user = userEvent.setup();
    // Au-delà du plafond de la liste : 1 200 réservations terminées, dont une seule reçue.
    reservationCounts.mockResolvedValueOnce({ total: 1201, by_status: { confirmed: 1, completed: 1200 }, limit: 500 });
    setup([reservation(), reservation({ id: 'r9', status: 'completed' })]);

    expect(await screen.findByText('1201')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /Historique \(1200\)/ }));
    expect(await screen.findByText('Les 1 réservations les plus récentes sur 1200.')).toBeInTheDocument();
  });
});
