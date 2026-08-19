import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReservationDTO } from '@/lib/apiTypes';
import Reservations from './Reservations';

const authState = { user: { id: 'u1', email: 'c@example.com', role: 'cyclist' }, loading: false, userRole: 'cyclist', signOut: vi.fn() };
const reservationsState: { reservations: ReservationDTO[]; loading: boolean; cancelReservation: ReturnType<typeof vi.fn> } = {
  reservations: [],
  loading: false,
  cancelReservation: vi.fn(),
};

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => authState }));
vi.mock('@/hooks/useReservations', () => ({ useReservations: () => reservationsState }));
vi.mock('@/lib/api', () => ({ api: { canReview: vi.fn().mockResolvedValue({ canReview: true }) } }));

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

  it('offers the deposit code and the receipt once paid', () => {
    reservationsState.reservations = [reservation({ status: 'confirmed', payment_status: 'paid' })];
    renderPage();

    expect(screen.getByRole('button', { name: /QR Code/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reçu' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Payer' })).not.toBeInTheDocument();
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
});
