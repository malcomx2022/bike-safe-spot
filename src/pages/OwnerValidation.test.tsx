import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReservationDTO } from '@/lib/apiTypes';
import { ApiError } from '@/lib/api';
import OwnerValidation from './OwnerValidation';

const listReservations = vi.fn();

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'o1', email: 'owner@example.com', role: 'owner' },
    userRole: 'owner',
    loading: false,
    signOut: vi.fn(),
  }),
}));
vi.mock('@/hooks/useValidation', () => ({
  useValidation: () => ({
    validateByPin: vi.fn(),
    validateByQR: vi.fn(),
    getValidationByReservation: vi.fn(),
    checkOut: vi.fn(),
  }),
}));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, api: { listReservations: (...a: unknown[]) => listReservations(...a) } };
});

// Fin dépassée de 5 minutes : sous l'ancien seuil de 15 min de l'interface,
// alors que le serveur facture déjà une heure entière.
const fiveMinutesAgo = () => new Date(Date.now() - 5 * 60_000).toISOString();

const reservation = (over: Partial<ReservationDTO> = {}): ReservationDTO =>
  ({
    id: 'r1',
    cyclist_id: 'c1',
    concierge_id: 'cs1',
    start_date: new Date(Date.now() - 3 * 3_600_000).toISOString(),
    end_date: fiveMinutesAgo(),
    total_amount: 8,
    status: 'in_progress',
    payment_status: 'paid',
    payment_intent_id: null,
    special_requests: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    profiles: { id: 'c1', email: 'c@example.com', full_name: 'Jean Cycliste', phone: null },
    concierge_services: { id: 'cs1', name: 'Conciergerie A', hourly_rate: 3 },
    ...over,
  }) as ReservationDTO;

const renderPage = () =>
  render(
    <MemoryRouter>
      <OwnerValidation />
    </MemoryRouter>,
  );

describe('OwnerValidation', () => {
  it('only lists reservations that actually have a bike deposited', async () => {
    listReservations.mockResolvedValue([reservation()]);
    renderPage();

    await screen.findByText('Jean Cycliste');
    expect(listReservations).toHaveBeenCalledWith({ scope: 'owner', status: 'in_progress' });
  });

  it('announces the overtime the server will really bill, with no 15-minute grace', async () => {
    listReservations.mockResolvedValue([reservation()]);
    renderPage();

    // 5 minutes de retard -> 1 heure entamée -> 3 € au tarif horaire.
    expect(await screen.findByText(/Dépassement d'horaire/)).toBeInTheDocument();
    expect(screen.getByText(/1 h ×/)).toBeInTheDocument();
    // Le montant apparaît dans la phrase et dans sa mise en évidence.
    expect(screen.getAllByText(/3,00/).length).toBeGreaterThan(0);
    expect(screen.getByText(/reste à percevoir/)).toBeInTheDocument();
  });

  it('survives a reservation whose relations are missing', async () => {
    listReservations.mockResolvedValue([
      reservation({ profiles: undefined, concierge_services: undefined }),
    ]);
    renderPage();

    expect(await screen.findByText('Cycliste')).toBeInTheDocument();
    expect(screen.getByText('Conciergerie')).toBeInTheDocument();
  });

  it('reports a load failure instead of claiming there is nothing to check out', async () => {
    listReservations.mockImplementation(() => Promise.reject(new ApiError(500, 'Serveur indisponible')));
    renderPage();

    // `waitFor` plutôt que `expect(await findByText(...)).toBeInTheDocument()` :
    // la seconde forme capture le nœud une fois, puis assure sur cette référence.
    // Le chargement fait deux mises à jour d'état à la suite (`setReservationsError`
    // puis `setLoadingReservations`) ; quand le runner est chargé et que React ne les
    // regroupe pas, le nœud trouvé peut être détaché par le rendu suivant avant que
    // l'assertion ne s'exécute — d'où l'échec « element could not be found in the
    // document » observé en CI, à 334 ms, très loin du délai d'attente. Ici la requête
    // est rejouée à chaque tentative : un détachement transitoire se résout tout seul.
    await waitFor(() => {
      expect(screen.getByText('Serveur indisponible')).toBeInTheDocument();
    });
    expect(screen.queryByText('Aucun vélo actuellement déposé')).not.toBeInTheDocument();
  });
});
