import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { ReservationDTO } from '@/lib/apiTypes';
import OwnerAgenda from './OwnerAgenda';

const listMyConcierges = vi.fn();
const listReservations = vi.fn();
const listBlocks = vi.fn();
const conciergeCalendarUrl = vi.fn();
const regenerateConciergeCalendarUrl = vi.fn();

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'o1', email: 'owner@example.com', role: 'owner' },
    userRole: 'owner',
    loading: false,
    signOut: vi.fn(),
  }),
}));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    api: {
      listMyConcierges: (...a: unknown[]) => listMyConcierges(...a),
      listReservations: (...a: unknown[]) => listReservations(...a),
      listBlocks: (...a: unknown[]) => listBlocks(...a),
      conciergeCalendarUrl: (...a: unknown[]) => conciergeCalendarUrl(...a),
      regenerateConciergeCalendarUrl: (...a: unknown[]) => regenerateConciergeCalendarUrl(...a),
    },
  };
});

// Fixed clock: the agenda shows a running reservation both under the selected day
// and under "Prochaines échéances", so whether a fixture appears once or twice
// depends on the current time. Pinning it keeps the assertions deterministic —
// same reason the e2e suite pins its timezone.
const NOW = new Date(2030, 5, 14, 12, 0, 0);
const at = (hour: number) =>
  new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate(), hour).toISOString();

const reservation = (over: Partial<ReservationDTO> = {}): ReservationDTO =>
  ({
    id: 'r1',
    cyclist_id: 'c1',
    concierge_id: 'cs1',
    start_date: at(9),
    end_date: at(11),
    total_amount: 8,
    status: 'confirmed',
    payment_status: 'paid',
    payment_intent_id: null,
    special_requests: null,
    created_at: at(1),
    updated_at: at(1),
    profiles: { id: 'c1', email: 'c@example.com', full_name: 'Jean Cycliste', phone: null },
    ...over,
  }) as ReservationDTO;

/**
 * Une réservation apparaît à deux endroits par conception : la carte du jour
 * sélectionné et « Prochaines échéances ». La seconde ne la retient que tant que
 * `end >= now`, si bien qu'un `getByText` sur le nom du cycliste ne passait
 * qu'après l'heure de fin de la fixture — vert le soir, rouge le matin.
 */
const cyclistRendered = async () => (await screen.findAllByText('Jean Cycliste')).length > 0;

const setup = (reservations: ReservationDTO[]) => {
  listMyConcierges.mockResolvedValue([{ id: 'cs1', name: 'Conciergerie A' }]);
  listReservations.mockResolvedValue(reservations);
  listBlocks.mockResolvedValue([]);
  conciergeCalendarUrl.mockResolvedValue({ url: 'https://api.test/calendar.ics?token=old' });
  return render(
    <MemoryRouter>
      <OwnerAgenda />
    </MemoryRouter>,
  );
};

describe('OwnerAgenda', () => {
  beforeEach(() => {
    // Only Date is faked: timers stay real so `findBy*` and userEvent behave normally.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('asks the server for one concierge instead of filtering everything client-side', async () => {
    setup([reservation()]);
    expect(await cyclistRendered()).toBe(true);
    expect(listReservations).toHaveBeenCalledWith({ scope: 'owner', conciergeId: 'cs1' });
  });

  it('shows the reservation status in French, with a formatted amount', async () => {
    setup([reservation()]);
    expect(await screen.findByText(/Confirmée · 8,00/)).toBeInTheDocument();
  });

  it('keeps a completed reservation readable but marks it as no longer occupying', async () => {
    setup([reservation({ status: 'completed' })]);
    expect(await cyclistRendered()).toBe(true);
    // Le flux iCal exclut `completed` : l'agenda doit le signaler, pas le compter
    // comme un créneau pris.
    expect(screen.getByText('Terminée')).toBeInTheDocument();
    expect(screen.queryByText('Réservation')).not.toBeInTheDocument();
  });

  it('lets the owner revoke a shared calendar link', async () => {
    regenerateConciergeCalendarUrl.mockResolvedValue({ url: 'https://api.test/calendar.ics?token=new' });
    const user = userEvent.setup();
    setup([]);

    // `findByLabelText` n'attend que le champ : sa valeur arrive au retour de
    // `conciergeCalendarUrl`, un tick plus tard. Attendre la valeur, comme le
    // fait déjà l'assertion sur le lien régénéré ci-dessous.
    expect(
      await screen.findByDisplayValue('https://api.test/calendar.ics?token=old'),
    ).toHaveAccessibleName("Lien d'abonnement à l'agenda");

    await user.click(screen.getByRole('button', { name: /Régénérer le lien/ }));

    expect(regenerateConciergeCalendarUrl).toHaveBeenCalledWith('cs1');
    expect(await screen.findByDisplayValue('https://api.test/calendar.ics?token=new')).toBeInTheDocument();
  });

  it('does not present a failed load as an owner without concierges', async () => {
    listMyConcierges.mockImplementation(() => Promise.reject(new Error('boom')));
    render(
      <MemoryRouter>
        <OwnerAgenda />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Impossible de charger vos conciergeries.')).toBeInTheDocument();
    expect(screen.queryByText("Vous n'avez pas encore de conciergerie.")).not.toBeInTheDocument();
  });
});
