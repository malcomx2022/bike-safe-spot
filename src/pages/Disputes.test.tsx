import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { DisputeDTO, ReservationDTO } from '@/lib/apiTypes';
import { ApiError } from '@/lib/api';
import Disputes from './Disputes';

const listDisputes = vi.fn();
/** Page de `GET /disputes` contenant ces litiges. */
const pageOf = (list: { status?: string }[]) => ({
  disputes: list,
  total: list.length,
  limit: 20,
  offset: 0,
  counts: {
    open: list.filter((d) => (d.status ?? 'open') === 'open').length,
    closed: list.filter((d) => (d.status ?? 'open') !== 'open').length,
  },
});

const listReservations = vi.fn();
const createDispute = vi.fn();

const authState = { user: { id: 'c1', email: 'c@example.com', role: 'cyclist' }, userRole: 'cyclist', loading: false, signOut: vi.fn() };

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => authState }));
// Lot AK (D7) : réglages publics (médiateur) ; vides par défaut, renseignés dans un test.
const configState: { mediator_name: string; mediator_url: string; mediator_address: string } = {
  mediator_name: '',
  mediator_url: '',
  mediator_address: '',
};
vi.mock('@/hooks/useConfig', () => ({ useConfig: () => configState }));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    api: {
      listDisputes: (...a: unknown[]) => listDisputes(...a),
      listReservations: (...a: unknown[]) => listReservations(...a),
      createDispute: (...a: unknown[]) => createDispute(...a),
    },
  };
});

const concierge = { id: 'cs1', name: 'Conciergerie du Parc', address: '12 rue des Lilas', city: 'Lyon' };

const reservation = (over: Partial<ReservationDTO> = {}): ReservationDTO =>
  ({
    id: '1c1726cf-0000-4000-8000-000000000001',
    cyclist_id: 'c1',
    concierge_id: 'cs1',
    start_date: '2031-01-01T10:00:00.000Z',
    end_date: '2031-01-01T12:00:00.000Z',
    total_amount: 6,
    status: 'completed',
    payment_status: 'paid',
    concierge_services: concierge,
    ...over,
  }) as ReservationDTO;

const dispute = (over: Partial<DisputeDTO> = {}): DisputeDTO =>
  ({
    id: 'd1',
    reservation_id: '1c1726cf-0000-4000-8000-000000000001',
    cyclist_id: 'c1',
    reason: 'Vélo rendu endommagé',
    status: 'open',
    resolution: null,
    refund_amount: null,
    resolved_by: null,
    resolved_at: null,
    created_at: '2031-01-02T09:00:00.000Z',
    updated_at: '2031-01-02T09:00:00.000Z',
    reservations: reservation(),
    ...over,
  }) as DisputeDTO;

const renderPage = () =>
  render(
    <MemoryRouter>
      <Disputes />
    </MemoryRouter>,
  );

describe('Disputes', () => {
  beforeEach(() => {
    authState.userRole = 'cyclist';
    createDispute.mockClear();
    Object.assign(configState, { mediator_name: '', mediator_url: '', mediator_address: '' });
  });

  it('indique au cycliste le médiateur de la consommation, une fois renseigné (Lot AK, D7)', async () => {
    listDisputes.mockResolvedValue(pageOf([]));
    listReservations.mockResolvedValue([]);
    const { unmount } = renderPage();
    expect(await screen.findByText('Aucun litige.')).toBeInTheDocument();
    expect(screen.queryByText(/médiateur de la consommation/)).not.toBeInTheDocument();
    unmount();

    Object.assign(configState, { mediator_name: 'Médiateur Exemple', mediator_url: 'https://mediateur.example' });
    renderPage();
    expect(await screen.findByText(/médiateur de la consommation/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Médiateur Exemple' })).toHaveAttribute('href', 'https://mediateur.example');
  });

  it('ne montre pas le médiateur à l’hôte (le recours vise la plateforme)', async () => {
    authState.userRole = 'owner';
    Object.assign(configState, { mediator_name: 'Médiateur Exemple', mediator_url: 'https://mediateur.example' });
    listDisputes.mockResolvedValue(pageOf([]));
    listReservations.mockResolvedValue([]);
    renderPage();
    expect(await screen.findByText(/Les litiges ouverts par vos clients/)).toBeInTheDocument();
    expect(screen.queryByText(/médiateur de la consommation/)).not.toBeInTheDocument();
  });

  it('offers the disputable reservations instead of asking for a UUID', async () => {
    listDisputes.mockResolvedValue(pageOf([]));
    listReservations.mockResolvedValue([reservation()]);
    renderPage();

    // L'identifiant complet n'est affiché nulle part dans l'application : le
    // champ texte qui le réclamait laisse place à une liste de choix.
    expect(await screen.findByLabelText('Réservation concernée')).toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/1c1726cf/)).not.toBeInTheDocument();
    expect(screen.getByText('Choisir une réservation')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Envoyer/ })).toBeEnabled();
    // Lot J : filtrées en base, pas parmi les N dernières réservations de toutes sortes.
    expect(listReservations).toHaveBeenCalledWith({ scope: 'mine', payment: 'disputable' });
  });

  it('excludes reservations that are unpaid or already disputed', async () => {
    listDisputes.mockResolvedValue(pageOf([dispute()]));
    listReservations.mockResolvedValue([
      reservation(), // litige déjà ouvert
      reservation({ id: 'r-unpaid', payment_status: 'pending' }),
    ]);
    renderPage();

    expect(await screen.findByText(/Aucune réservation contestable/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Envoyer/ })).toBeDisabled();
  });

  it('names the concierge and the dates of the disputed reservation', async () => {
    listDisputes.mockResolvedValue(pageOf([dispute()]));
    listReservations.mockResolvedValue([]);
    renderPage();

    expect(await screen.findByText('Conciergerie du Parc')).toBeInTheDocument();
    expect(screen.getByText(/12 rue des Lilas, Lyon/)).toBeInTheDocument();
    expect(screen.getByText(/6,00/)).toBeInTheDocument();
  });

  it('shows a load failure instead of claiming there is no dispute', async () => {
    listDisputes.mockImplementation(() => Promise.reject(new ApiError(500, 'Serveur indisponible')));
    listReservations.mockResolvedValue([]);
    renderPage();

    expect(await screen.findByText('Serveur indisponible')).toBeInTheDocument();
    expect(screen.queryByText('Aucun litige.')).not.toBeInTheDocument();
  });

  it('points an admin to their own dispute console', async () => {
    authState.userRole = 'admin';
    listDisputes.mockResolvedValue(pageOf([]));
    listReservations.mockResolvedValue([]);
    renderPage();

    expect(await screen.findByRole('button', { name: /Ouvrir la gestion des litiges/ })).toBeInTheDocument();
    // Le formulaire de déclaration n'a pas de sens pour un admin.
    expect(screen.queryByText('Déclarer un litige')).not.toBeInTheDocument();
  });
});
