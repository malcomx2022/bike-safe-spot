import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { ReservationDTO } from '@/lib/apiTypes';
import Reservations from './Reservations';

const authState = { user: { id: 'u1', email: 'c@example.com', role: 'cyclist' }, loading: false, userRole: 'cyclist', signOut: vi.fn() };
const refetch = vi.fn();
const reservationsState: {
  reservations: ReservationDTO[];
  loading: boolean;
  error: string | null;
  refetch: ReturnType<typeof vi.fn>;
  cancelReservation: ReturnType<typeof vi.fn>;
  counts?: { total: number; by_status: Record<string, number>; limit: number } | null;
  total?: number;
  hasMore?: boolean;
  loadingMore?: boolean;
  loadMore?: ReturnType<typeof vi.fn>;
} = {
  reservations: [],
  loading: false,
  error: null,
  refetch,
  cancelReservation: vi.fn(),
};

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => authState }));
vi.mock('@/hooks/useReservations', () => ({ useReservations: () => reservationsState }));

const concierge = {
  id: 'c1',
  name: 'Conciergerie du Parc',
  address: '12 rue des Lilas',
  city: 'Lyon',
  postal_code: '69001',
  cancellation_cutoff_hours: 24,
  cancellation_fee_rate: 0.3,
} as ReservationDTO['concierge_services'];

const reservation = (over: Partial<ReservationDTO>): ReservationDTO =>
  ({
    id: over.id ?? 'r1',
    cyclist_id: 'u1',
    concierge_id: 'c1',
    start_date: '2031-01-01T10:00:00.000Z',
    end_date: '2031-01-01T12:00:00.000Z',
    total_amount: 4,
    status: 'pending',
    payment_status: 'pending',
    payment_intent_id: null,
    special_requests: null,
    created_at: '2030-12-01T09:00:00.000Z',
    updated_at: '2030-12-01T09:00:00.000Z',
    concierge_services: concierge,
    ...over,
  }) as ReservationDTO;

const renderPage = () =>
  render(
    <MemoryRouter>
      <Reservations />
    </MemoryRouter>,
  );

describe('Reservations', () => {
  beforeEach(() => {
    reservationsState.reservations = [];
    reservationsState.error = null;
    reservationsState.counts = null;
    reservationsState.total = 0;
    reservationsState.hasMore = false;
    reservationsState.loadingMore = false;
    reservationsState.loadMore = vi.fn();
    refetch.mockReset();
  });

  it('annonce un dépassement dû et mène à son règlement', async () => {
    reservationsState.reservations = [
      reservation({ status: 'completed', payment_status: 'paid', overstay_amount: 6, overstay_hours: 3, overstay_status: 'pending' }),
    ];
    renderPage();
    // Annoncé dès l'arrivée, sans attendre l'onglet « Terminées ».
    expect(screen.getByRole('alert')).toHaveTextContent('Vous avez un dépassement à régler');
    await userEvent.click(screen.getByRole('tab', { name: /Terminées/ }));
    expect(await screen.findByText(/Dépassement à régler : 6,00\s€/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Régler le dépassement' })).toBeInTheDocument();
  });

  it('ne réclame plus rien pour un dépassement réglé ou abandonné', async () => {
    reservationsState.reservations = [
      reservation({ id: 'r1', status: 'completed', payment_status: 'paid', overstay_amount: 6, overstay_status: 'paid' }),
      reservation({ id: 'r2', status: 'completed', payment_status: 'paid', overstay_amount: 4, overstay_status: 'waived' }),
    ];
    renderPage();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: /Terminées/ }));
    expect(await screen.findByText(/Dépassement réglé : 6,00\s€/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Régler le dépassement' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Dépassement à régler/)).not.toBeInTheDocument();
  });

  it('distingue une panne de chargement d’un compte sans réservation', async () => {
    // Le hook ne remontait que le toast : un échec s'affichait « Vous n'avez pas
    // encore de réservation », un compte vide.
    reservationsState.error = 'Service indisponible';
    renderPage();

    expect(screen.getByText('Chargement impossible')).toBeInTheDocument();
    expect(screen.getByText('Service indisponible')).toBeInTheDocument();
    expect(screen.queryByText(/Vous n'avez pas encore de réservation/)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(refetch).toHaveBeenCalled();
  });

  it('lit la présence d’un avis sur la réservation, sans requête par ligne', async () => {
    // « Mes réservations » interrogeait /reviews/can-review une fois par
    // réservation terminée : douze requêtes pour douze cartes.
    reservationsState.reservations = [
      reservation({ id: 'r1', status: 'completed', payment_status: 'paid', has_review: false }),
      reservation({ id: 'r2', status: 'completed', payment_status: 'paid', has_review: true }),
    ];
    renderPage();
    // Les réservations terminées vivent dans l'onglet « Terminées ».
    await userEvent.click(screen.getByRole('tab', { name: /Terminées/ }));

    expect(await screen.findByRole('button', { name: /Laisser un avis/ })).toBeInTheDocument();
    expect(screen.getByText('Vous avez laissé un avis')).toBeInTheDocument();
  });

  it('names the concierge and shows the booked hours, not just the day', () => {
    reservationsState.reservations = [reservation({})];
    renderPage();

    expect(screen.getByText('Conciergerie du Parc')).toBeInTheDocument();
    expect(screen.getByText(/12 rue des Lilas, 69001 Lyon/)).toBeInTheDocument();
    // L'heure doit apparaître : le service est facturé à l'heure.
    expect(screen.getByText(/Du 1 janvier 2031 à \d{2}:00/)).toBeInTheDocument();
  });

  it('offers payment — and never the deposit code — while the reservation is unpaid', () => {
    reservationsState.reservations = [reservation({ status: 'pending', payment_status: 'pending' })];
    renderPage();

    expect(screen.getByRole('button', { name: 'Payer' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /QR Code/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reçu' })).not.toBeInTheDocument();
  });

  it('tells the cyclist when an unpaid reservation will be cancelled', () => {
    reservationsState.reservations = [
      reservation({ status: 'pending', payment_status: 'pending', expires_at: '2031-02-01T09:30:00.000Z' }),
    ];
    renderPage();
    expect(screen.getByText(/À payer avant le 1 février 2031 à 09:30/)).toBeInTheDocument();
  });

  it('offers the deposit code and the receipt once paid', () => {
    reservationsState.reservations = [reservation({ status: 'confirmed', payment_status: 'paid' })];
    renderPage();

    expect(screen.getByRole('button', { name: /QR Code/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reçu' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Payer' })).not.toBeInTheDocument();
  });

  it('garde le code de dépôt et le reçu après un remboursement partiel (lot C)', () => {
    reservationsState.reservations = [reservation({ status: 'confirmed', payment_status: 'partially_refunded' })];
    renderPage();

    expect(screen.getByRole('button', { name: /QR Code/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reçu' })).toBeInTheDocument();
  });

  it('translates in_progress instead of leaking the technical status', () => {
    reservationsState.reservations = [reservation({ status: 'in_progress', payment_status: 'paid' })];
    renderPage();

    expect(screen.getByText('En cours')).toBeInTheDocument();
    expect(screen.queryByText('in_progress')).not.toBeInTheDocument();
  });

  it('splits reservations across the tabs by status', () => {
    reservationsState.reservations = [
      reservation({ id: 'r1', status: 'confirmed', payment_status: 'paid' }),
      reservation({ id: 'r2', status: 'completed', payment_status: 'paid' }),
      reservation({ id: 'r3', status: 'cancelled', payment_status: 'refunded' }),
    ];
    renderPage();

    const tabs = screen.getAllByRole('tab');
    expect(within(tabs[0]).getByText('À venir (1)')).toBeInTheDocument();
    expect(within(tabs[1]).getByText('Terminées (1)')).toBeInTheDocument();
    expect(within(tabs[2]).getByText('Annulées (1)')).toBeInTheDocument();
  });

  it('ne propose pas d’annuler une période de pass : elle se gère depuis le pass', () => {
    reservationsState.reservations = [
      reservation({ id: 'rp', status: 'confirmed', payment_status: 'paid', pass_id: 'p1' }),
    ];
    renderPage();
    expect(screen.queryByRole('button', { name: 'Annuler la réservation' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Gérer mon pass' })).toBeInTheDocument();
  });

  it('propose d’annuler une réservation ordinaire', () => {
    reservationsState.reservations = [reservation({ id: 'ro', status: 'confirmed', payment_status: 'paid' })];
    renderPage();
    expect(screen.getByRole('button', { name: 'Annuler la réservation' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Gérer mon pass' })).not.toBeInTheDocument();
  });

  it('compte les onglets sur le total serveur et charge les réservations plus anciennes (lot J)', async () => {
    reservationsState.reservations = [reservation({ id: 'r1', status: 'confirmed', payment_status: 'paid' })];
    reservationsState.counts = { total: 640, by_status: { confirmed: 1, completed: 600, cancelled: 39 }, limit: 500 };
    reservationsState.total = 640;
    reservationsState.hasMore = true;
    renderPage();

    expect(screen.getByRole('tab', { name: /Terminées \(600\)/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Annulées \(39\)/ })).toBeInTheDocument();
    expect(screen.getByText(/1 réservations affichées sur 640/)).toBeInTheDocument();

    // Un onglet dont les réservations ne sont pas encore chargées ne se dit pas vide.
    await userEvent.click(screen.getByRole('tab', { name: /Terminées/ }));
    expect(await screen.findByText(/plus anciennes : affichez la suite/)).toBeInTheDocument();
    expect(screen.queryByText(/Aucune réservation dans/)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Afficher les réservations plus anciennes' }));
    expect(reservationsState.loadMore).toHaveBeenCalled();
  });
});
