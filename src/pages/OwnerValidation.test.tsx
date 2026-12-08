import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { ReservationDTO } from '@/lib/apiTypes';
import { ApiError } from '@/lib/api';
import OwnerValidation from './OwnerValidation';

const listReservations = vi.fn();

// L'objet est construit UNE fois et renvoyé tel quel à chaque appel. C'est la
// condition d'isolation de ce fichier : `OwnerValidation` recharge sur
// `useEffect(..., [user, userRole])`, donc un mock qui renvoie un littéral neuf à
// chaque rendu change l'identité de `user` et refait partir l'effet. Le second
// chargement repasse par `setReservationsError(null)` avant de rejeter : entre les
// deux, l'écran affiche « Aucun vélo actuellement déposé » alors qu'il vient
// d'annoncer une erreur. Cette fenêtre est la cause des échecs intermittents du job
// Frontend en CI. Mesuré : mock instable → 2 chargements, mock stable → 1, et la
// fenêtre disparaît. Le vrai `useAuth` tient `user` dans un `useState` : il est déjà
// stable en production, c'est bien le mock qui était en cause.
const authValue = vi.hoisted(() => ({
  user: { id: 'o1', email: 'owner@example.com', role: 'owner' },
  userRole: 'owner',
  loading: false,
  signOut: () => {},
}));

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => authValue }));
const validateByPin = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/useValidation', () => ({
  useValidation: () => ({
    validateByPin,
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

  it('tolerates a short delay: nothing is due within the 15-minute grace', async () => {
    listReservations.mockResolvedValue([reservation()]);
    renderPage();

    // 5 minutes de retard : dans la tolérance.
    expect(await screen.findByText(/15 minutes de tolérance : aucun dépassement dû/)).toBeInTheDocument();
    expect(screen.queryByText(/à régler par le cycliste/)).not.toBeInTheDocument();
  });

  it('announces the overstay as a separate sum the cyclist pays online', async () => {
    listReservations.mockResolvedValue([
      reservation({
        start_date: new Date(Date.now() - 3 * 3_600_000).toISOString(),
        end_date: new Date(Date.now() - 30 * 60_000).toISOString(),
      }),
    ]);
    renderPage();

    // 30 minutes de retard -> 1 heure entamée -> 3 € au tarif horaire.
    expect(await screen.findByText(/Dépassement : 3,00\s€ à régler par le cycliste/)).toBeInTheDocument();
    expect(screen.getByText(/1 h entamée ×/)).toBeInTheDocument();
    expect(screen.getByText(/Rendez le vélo dans tous les cas/)).toBeInTheDocument();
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

    // Les deux affirmations tiennent dans le même `waitFor` : ce que ce test défend,
    // c'est qu'annoncer une panne et annoncer « rien à clôturer » s'excluent, et une
    // assertion capturée hors de l'attente peut tomber sur un rendu intermédiaire.
    await waitFor(() => {
      expect(screen.getByText('Serveur indisponible')).toBeInTheDocument();
      expect(screen.queryByText('Aucun vélo actuellement déposé')).not.toBeInTheDocument();
    });
  });

  it('lot U : un code PIN refusé reste dans le champ, un code accepté le vide', async () => {
    listReservations.mockResolvedValue([]);
    const user = userEvent.setup();
    renderPage();
    const pin = await screen.findByLabelText('Code PIN (4 chiffres)');
    validateByPin.mockResolvedValueOnce(null);
    await user.type(pin, '1234');
    await user.click(screen.getByRole('button', { name: /Valider le code PIN/ }));
    expect(validateByPin).toHaveBeenCalledWith('1234');
    expect(pin).toHaveValue('1234');

    validateByPin.mockResolvedValueOnce({ id: 'v1' });
    await user.click(screen.getByRole('button', { name: /Valider le code PIN/ }));
    await waitFor(() => expect(pin).toHaveValue(''));
  });
});
