import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import type { ReservationDTO } from '@/lib/apiTypes';
import { ApiError } from '@/lib/api';
import ReservationQRCode from './ReservationQRCode';

const getReservation = vi.fn();
const getValidationByReservation = vi.fn();
const navigate = vi.fn();
const listReservations = vi.fn();

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'cy1', email: 'jean@example.com', role: 'cyclist' },
    userRole: 'cyclist',
    loading: false,
    signOut: vi.fn(),
  }),
}));
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return { ...actual, useNavigate: () => navigate };
});
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    api: {
      getReservation: (...a: unknown[]) => getReservation(...a),
      getValidationByReservation: (...a: unknown[]) => getValidationByReservation(...a),
      listReservations: (...a: unknown[]) => listReservations(...a),
    },
  };
});
vi.mock('qrcode', () => ({ default: { toDataURL: async () => 'data:image/png;base64,AAA' } }));

const reservation = (over: Partial<ReservationDTO> = {}): ReservationDTO =>
  ({
    id: 'r1',
    cyclist_id: 'cy1',
    concierge_id: 'cs1',
    start_date: '2030-09-01T08:00:00.000Z',
    end_date: '2030-09-01T18:00:00.000Z',
    total_amount: 1234.5,
    status: 'confirmed',
    payment_status: 'paid',
    payment_intent_id: null,
    special_requests: null,
    created_at: '2030-08-01T10:00:00.000Z',
    updated_at: '2030-08-01T10:00:00.000Z',
    concierge_services: {
      id: 'cs1',
      name: 'Abri Part-Dieu',
      address: '1 rue de la Gare',
      city: 'Lyon',
      postal_code: '69003',
    },
    has_review: false,
    ...over,
  }) as ReservationDTO;

const code = { id: 'v1', reservation_id: 'r1', qr_code: 'QR-XYZ', pin_code: '4821', is_validated: false };

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/reservation/r1/qr']}>
      <Routes>
        <Route path="/reservation/:id/qr" element={<ReservationQRCode />} />
      </Routes>
    </MemoryRouter>,
  );

describe('ReservationQRCode', () => {
  beforeEach(() => {
    for (const fn of [getReservation, getValidationByReservation, navigate, listReservations]) fn.mockReset();
    getReservation.mockResolvedValue(reservation());
    getValidationByReservation.mockResolvedValue(code);
  });

  it('montre encore le code après un remboursement partiel (lot C)', async () => {
    getReservation.mockResolvedValue(reservation({ payment_status: 'partially_refunded' }));
    renderPage();
    expect(await screen.findByText('4821')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Payer/ })).toBeNull();
  });

  it('ne charge que la réservation concernée', async () => {
    renderPage();
    await screen.findByText('4821');
    // La page passait par la liste complète des réservations du cycliste :
    // 55 kio téléchargés pour afficher un code.
    expect(getReservation).toHaveBeenCalledWith('r1');
    expect(listReservations).not.toHaveBeenCalled();
  });

  it('ne propose pas de payer une réservation annulée', async () => {
    getReservation.mockResolvedValue(
      reservation({ status: 'cancelled', payment_status: 'refunded' }),
    );
    renderPage();

    // Le seul test `payment_status === 'paid'` faisait retomber une réservation
    // annulée et remboursée dans la branche « pas encore payée ».
    expect(await screen.findByText('Réservation annulée')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Payer ma réservation/ })).not.toBeInTheDocument();
    expect(getValidationByReservation).not.toHaveBeenCalled();
  });

  it('propose de payer une réservation réellement impayée', async () => {
    getReservation.mockResolvedValue(reservation({ status: 'pending', payment_status: 'pending' }));
    renderPage();
    expect(await screen.findByRole('button', { name: /Payer ma réservation/ })).toBeInTheDocument();
  });

  it('renvoie vers le reçu et l’avis quand le séjour est terminé', async () => {
    const user = userEvent.setup();
    getReservation.mockResolvedValue(reservation({ status: 'completed' }));
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Laisser un avis' }));
    expect(navigate).toHaveBeenCalledWith('/reservation/r1/review');
  });

  it('signale une panne au lieu de faire pulser des squelettes', async () => {
    getValidationByReservation.mockRejectedValue(new ApiError(503, 'Service indisponible'));
    renderPage();

    expect(await screen.findByText('Service indisponible')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Réessayer/ })).toBeInTheDocument();
    expect(document.querySelectorAll('.animate-pulse').length).toBe(0);
  });

  it('distingue « pas encore de code » (404) d’une panne', async () => {
    // Le hook avalait indistinctement les deux et renvoyait `null`.
    getValidationByReservation.mockRejectedValue(new ApiError(404, 'Code de validation introuvable'));
    renderPage();

    expect(await screen.findByText(/Aucun code de dépôt n'est encore disponible/)).toBeInTheDocument();
    expect(screen.queryByText('Code de validation introuvable')).not.toBeInTheDocument();
  });

  it('réessaie sur demande', async () => {
    const user = userEvent.setup();
    getValidationByReservation.mockRejectedValue(new ApiError(503, 'Service indisponible'));
    renderPage();
    const retry = await screen.findByRole('button', { name: /Réessayer/ });

    getValidationByReservation.mockResolvedValue(code);
    await user.click(retry);
    expect(await screen.findByText('4821')).toBeInTheDocument();
  });

  it('dit de quelle réservation il s’agit', async () => {
    renderPage();
    // La page n'affichait qu'un identifiant tronqué, un montant et deux badges :
    // impossible de vérifier qu'on présentait le bon code au bon endroit.
    expect(await screen.findByText('Abri Part-Dieu')).toBeInTheDocument();
    expect(screen.getByText(/1 rue de la Gare, 69003 Lyon/)).toBeInTheDocument();
    // Début et fin : deux lignes, le même jour dans cette fixture.
    expect(screen.getAllByText(/1 septembre 2030/)).toHaveLength(2);
  });

  it('formate le montant en français', async () => {
    renderPage();
    // `toFixed(2)` rendait « 1234.50 € ».
    expect(await screen.findByText(/^1\s?234,50\s?€$/)).toBeInTheDocument();
  });

  it('confirme un code déjà validé', async () => {
    getValidationByReservation.mockResolvedValue({ ...code, is_validated: true });
    renderPage();
    expect(await screen.findByText('Réservation validée')).toBeInTheDocument();
  });

  it('signale une réservation introuvable', async () => {
    getReservation.mockRejectedValue(new ApiError(404, 'Réservation introuvable'));
    renderPage();
    await waitFor(() => expect(screen.getByText('Réservation introuvable')).toBeInTheDocument());
  });
});
