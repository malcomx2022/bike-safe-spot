import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import type { ReservationDTO } from '@/lib/apiTypes';
import { ApiError } from '@/lib/api';
import ReviewPage from './ReviewPage';

const getReservation = vi.fn();
const createReview = vi.fn();
const navigate = vi.fn();
let authUser: { id: string; email: string; role: string } | null = null;

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: authUser, userRole: authUser?.role ?? null, loading: false, signOut: vi.fn() }),
}));
vi.mock('@/hooks/useReviews', () => ({
  useReviews: () => ({ createReview: (...a: unknown[]) => createReview(...a) }),
}));
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return { ...actual, useNavigate: () => navigate };
});
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, api: { getReservation: (...a: unknown[]) => getReservation(...a) } };
});

const reservation = (over: Partial<ReservationDTO> = {}): ReservationDTO =>
  ({
    id: 'r1',
    cyclist_id: 'cy1',
    concierge_id: 'cs1',
    start_date: '2030-09-01T08:00:00.000Z',
    end_date: '2030-09-01T18:00:00.000Z',
    total_amount: 12,
    status: 'completed',
    payment_status: 'paid',
    payment_intent_id: null,
    special_requests: null,
    created_at: '2030-08-01T10:00:00.000Z',
    updated_at: '2030-08-01T10:00:00.000Z',
    concierge_services: { id: 'cs1', name: 'Abri Part-Dieu' },
    has_review: false,
    ...over,
  }) as ReservationDTO;

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/reservation/r1/review']}>
      <Routes>
        <Route path="/reservation/:reservationId/review" element={<ReviewPage />} />
        <Route path="/auth" element={<div>Page de connexion</div>} />
      </Routes>
    </MemoryRouter>,
  );

describe('ReviewPage', () => {
  beforeEach(() => {
    for (const fn of [getReservation, createReview, navigate]) fn.mockReset();
    authUser = { id: 'cy1', email: 'jean@example.com', role: 'cyclist' };
    getReservation.mockResolvedValue(reservation());
  });

  it('envoie vers la connexion au lieu de tourner à vide', async () => {
    // L'effet ne s'exécutait que `if (reservationId && user)` : sans session,
    // `loading` restait vrai et la page tournait indéfiniment sur un écran vide.
    authUser = null;
    renderPage();
    expect(await screen.findByText('Page de connexion')).toBeInTheDocument();
  });

  it('ouvre le formulaire pour une réservation notable', async () => {
    renderPage();
    expect(await screen.findByText(/Comment s'est passée votre expérience à Abri Part-Dieu/)).toBeInTheDocument();
  });

  it('dit que l’avis est déjà déposé, au lieu de renvoyer sans un mot', async () => {
    getReservation.mockResolvedValue(reservation({ has_review: true }));
    renderPage();

    expect(await screen.findByText('Avis déjà déposé')).toBeInTheDocument();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('lot AF (F9) — propose « Réessayer » après une panne passagère, pas après un refus', async () => {
    getReservation.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(reservation());
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Laisser un avis' })).toBeInTheDocument();
    expect(getReservation).toHaveBeenCalledTimes(2);
  });

  it('lot AF (F9) — pas de « Réessayer » sur une réservation introuvable', async () => {
    getReservation.mockRejectedValueOnce(new ApiError(404, 'Introuvable'));
    renderPage();
    expect(await screen.findByText('Cette réservation est introuvable.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Réessayer' })).not.toBeInTheDocument();
  });

  it('explique qu’un séjour en cours n’est pas encore notable', async () => {
    getReservation.mockResolvedValue(reservation({ status: 'in_progress' }));
    renderPage();

    expect(await screen.findByText(/« En cours »/)).toBeInTheDocument();
    expect(screen.getByText(/une fois le séjour terminé/)).toBeInTheDocument();
  });

  it('signale une réservation introuvable', async () => {
    getReservation.mockRejectedValue(new ApiError(404, 'Réservation introuvable'));
    renderPage();
    expect(await screen.findByText('Cette réservation est introuvable.')).toBeInTheDocument();
  });

  it('refuse de noter la réservation d’autrui', async () => {
    getReservation.mockResolvedValue(reservation({ cyclist_id: 'quelquun-dautre' }));
    renderPage();
    expect(await screen.findByText("Cette réservation n'est pas la vôtre.")).toBeInTheDocument();
  });

  it('laisse un chemin de retour dans tous les cas de refus', async () => {
    getReservation.mockResolvedValue(reservation({ has_review: true }));
    renderPage();
    expect(
      await screen.findByRole('button', { name: 'Retour à mes réservations' }),
    ).toBeInTheDocument();
  });
});
