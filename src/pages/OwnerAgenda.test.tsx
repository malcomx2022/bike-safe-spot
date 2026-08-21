import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { BlockDTO, ConciergeDTO, ReservationDTO } from '@/lib/apiTypes';
import { ApiError } from '@/lib/api';
import OwnerAgenda from './OwnerAgenda';

const listMyConcierges = vi.fn();
const listReservations = vi.fn();
const listBlocks = vi.fn();
const conciergeCalendarUrl = vi.fn();
const regenerateConciergeCalendarUrl = vi.fn();
const createBlock = vi.fn();
const deleteBlock = vi.fn();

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
      createBlock: (...a: unknown[]) => createBlock(...a),
      deleteBlock: (...a: unknown[]) => deleteBlock(...a),
    },
  };
});

// Fixed clock: the agenda shows a running reservation both under the selected day
// and under "Prochaines échéances", so whether a fixture appears once or twice
// depends on the current time. Pinning it keeps the assertions deterministic —
// same reason the e2e suite pins its timezone.
const NOW = new Date(2030, 5, 14, 12, 0, 0);
const at = (hour: number, dayOffset = 0) =>
  new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() + dayOffset, hour).toISOString();

const concierge = (over: Partial<ConciergeDTO> = {}): ConciergeDTO =>
  ({
    id: 'cs1',
    owner_id: 'o1',
    name: 'Conciergerie A',
    capacity: 3,
    available_capacity: 3,
    is_active: true,
    approval_status: 'approved',
    ...over,
  }) as ConciergeDTO;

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

const block = (over: Partial<BlockDTO> = {}): BlockDTO =>
  ({
    id: 'b1',
    concierge_id: 'cs1',
    start_date: at(0),
    end_date: at(23),
    spots: 1,
    reason: 'Travaux de toiture',
    created_by: 'o1',
    created_at: at(1),
    ...over,
  }) as BlockDTO;

/**
 * Une réservation apparaît à deux endroits par conception : la carte du jour
 * sélectionné et « Prochaines échéances ». La seconde ne la retient que tant que
 * `end >= now`, si bien qu'un `getByText` sur le nom du cycliste ne passait
 * qu'après l'heure de fin de la fixture — vert le soir, rouge le matin.
 */
const cyclistRendered = async () => (await screen.findAllByText('Jean Cycliste')).length > 0;

const setup = (
  reservations: ReservationDTO[],
  opts: { concierges?: ConciergeDTO[]; blocks?: BlockDTO[] } = {},
) => {
  listMyConcierges.mockResolvedValue(opts.concierges ?? [concierge()]);
  listReservations.mockResolvedValue(reservations);
  listBlocks.mockResolvedValue(opts.blocks ?? []);
  conciergeCalendarUrl.mockResolvedValue({ url: 'https://api.test/calendar.ics?token=old' });
  return render(
    <MemoryRouter>
      <OwnerAgenda />
    </MemoryRouter>,
  );
};

/** La carte dont le titre est `title`. */
const card = (title: string) =>
  screen.getByText(title).closest('div[class*="rounded-lg"]') as HTMLElement;

/**
 * Jours peints dans la grille du calendrier. La requête doit rester dans le
 * `<table>` : la légende porte les mêmes classes de couleur.
 */
const paintedDays = (level: 'partial' | 'full') =>
  document.querySelectorAll(
    `table .${level === 'partial' ? 'bg-bike-orange' : 'bg-destructive'}\\/20`,
  ).length;

describe('OwnerAgenda', () => {
  beforeEach(() => {
    // Only Date is faked: timers stay real so `findBy*` and userEvent behave normally.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    for (const fn of [listMyConcierges, listReservations, listBlocks, conciergeCalendarUrl, regenerateConciergeCalendarUrl, createBlock, deleteBlock]) {
      fn.mockReset();
    }
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('borne la requête au mois affiché plutôt qu’à tout l’historique', async () => {
    setup([reservation()]);
    expect(await cyclistRendered()).toBe(true);
    // La route n'acceptait ni période ni limite : la page téléchargeait tout
    // l'historique du compte à chaque bascule de conciergerie.
    const call = listReservations.mock.calls.at(-1)![0];
    expect(call).toMatchObject({ scope: 'owner', conciergeId: 'cs1' });
    expect(new Date(call.from)).toEqual(new Date(2030, 4, 1));
    expect(new Date(call.to)).toEqual(new Date(2030, 7, 1));
  });

  it('recharge la fenêtre en changeant de mois', async () => {
    const user = userEvent.setup();
    setup([reservation()]);
    await cyclistRendered();
    listReservations.mockClear();

    await user.click(screen.getByRole('button', { name: /next month/i }));

    await waitFor(() => expect(listReservations).toHaveBeenCalled());
    expect(new Date(listReservations.mock.calls.at(-1)![0].from)).toEqual(new Date(2030, 5, 1));
  });

  it('distingue une journée partiellement occupée d’une journée complète', async () => {
    // 3 places ouvertes : une réservation laisse la journée partielle, trois la
    // remplissent. Le calendrier ne connaissait qu'un état « occupé ».
    const { rerender } = setup([reservation()]);
    await cyclistRendered();
    expect(paintedDays('partial')).toBeGreaterThan(0);
    expect(paintedDays('full')).toBe(0);

    listReservations.mockResolvedValue([
      reservation(),
      reservation({ id: 'r2' }),
      reservation({ id: 'r3' }),
    ]);
    rerender(
      <MemoryRouter>
        <OwnerAgenda key="full" />
      </MemoryRouter>,
    );
    await waitFor(() =>
      expect(paintedDays('full')).toBeGreaterThan(0),
    );
  });

  it('annonce les places prises et restantes du jour', async () => {
    setup([reservation()]);
    await cyclistRendered();
    expect(screen.getByText(/1 place\(s\) prise\(s\) sur 3 — 2 disponible\(s\)/)).toBeInTheDocument();
  });

  it('nomme le dépassement de capacité au lieu de compter « 6 sur 5 »', async () => {
    // Le serveur autorise un blocage sur une journée déjà pleine : fermer des
    // places déjà réservées est un signal légitime, mais la somme brute se
    // lisait comme une erreur de calcul.
    setup([reservation(), reservation({ id: 'r2' }), reservation({ id: 'r3' })], {
      blocks: [block({ spots: 2 })],
    });
    await cyclistRendered();
    expect(
      screen.getByText(/5 place\(s\) engagée\(s\) pour 3 ouverte\(s\) — capacité dépassée/),
    ).toBeInTheDocument();
  });

  it('n’affiche jamais l’agenda de la conciergerie précédente', async () => {
    const user = userEvent.setup();
    setup([reservation()], {
      concierges: [concierge(), concierge({ id: 'cs2', name: 'Conciergerie B' })],
    });
    await cyclistRendered();

    listReservations.mockRejectedValue(new ApiError(503, 'Service indisponible'));
    listBlocks.mockRejectedValue(new ApiError(503, 'Service indisponible'));
    await user.click(screen.getByRole('combobox', { name: 'Conciergerie' }));
    await user.click(await screen.findByRole('option', { name: /Conciergerie B/ }));

    // Le `catch` se contentait d'un toast : la page gardait les réservations et
    // le lien d'abonnement privé de la conciergerie précédente.
    expect(await screen.findByText('Service indisponible')).toBeInTheDocument();
    expect(screen.queryByText('Jean Cycliste')).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue(/calendar\.ics/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Réessayer/ })).toBeInTheDocument();
  });

  it('réessaie le chargement sur demande', async () => {
    const user = userEvent.setup();
    listMyConcierges.mockResolvedValue([concierge()]);
    listReservations.mockRejectedValue(new ApiError(503, 'Service indisponible'));
    listBlocks.mockResolvedValue([]);
    conciergeCalendarUrl.mockResolvedValue({ url: 'https://api.test/calendar.ics?token=old' });
    render(
      <MemoryRouter>
        <OwnerAgenda />
      </MemoryRouter>,
    );
    const retry = await screen.findByRole('button', { name: /Réessayer/ });

    listReservations.mockResolvedValue([reservation()]);
    await user.click(retry);
    expect(await cyclistRendered()).toBe(true);
  });

  it('distingue un blocage d’une réservation dans les prochaines échéances', async () => {
    setup([reservation({ start_date: at(9, 1), end_date: at(11, 1) })], { blocks: [block()] });
    await cyclistRendered();
    const upcoming = card('Prochaines échéances');
    // « Travaux de toiture » s'affichait exactement comme un nom de client.
    expect(within(upcoming).getByText('Blocage')).toBeInTheDocument();
    expect(within(upcoming).getByText('Réservation')).toBeInTheDocument();
  });

  it('bloque un créneau depuis l’agenda', async () => {
    const user = userEvent.setup();
    createBlock.mockResolvedValue(block());
    setup([]);

    // La page montrait les blocages sans permettre d'en poser un : il fallait
    // ressortir vers la fiche conciergerie.
    await user.click(await screen.findByRole('button', { name: /Bloquer le/ }));
    await user.click(screen.getByRole('button', { name: 'Bloquer ce créneau' }));

    await waitFor(() => expect(createBlock).toHaveBeenCalled());
    const [conciergeId, payload] = createBlock.mock.calls.at(-1)!;
    expect(conciergeId).toBe('cs1');
    expect(new Date(payload.start_date)).toEqual(new Date(2030, 5, 14, 8));
    expect(payload.spots).toBe(3);
  });

  it('retire un blocage depuis le jour sélectionné', async () => {
    const user = userEvent.setup();
    deleteBlock.mockResolvedValue(undefined);
    setup([], { blocks: [block()] });

    await user.click(await screen.findByRole('button', { name: /Retirer le blocage/ }));
    await waitFor(() => expect(deleteBlock).toHaveBeenCalledWith('cs1', 'b1'));
  });

  it('explique pourquoi l’agenda d’une conciergerie non validée est vide', async () => {
    const user = userEvent.setup();
    setup([], { concierges: [concierge({ approval_status: 'pending' })] });
    await user.click(await screen.findByRole('combobox', { name: 'Conciergerie' }));
    expect(
      await screen.findByRole('option', { name: /en attente de validation/ }),
    ).toBeInTheDocument();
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
    expect(paintedDays('partial')).toBe(0);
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
    listMyConcierges.mockRejectedValue(new Error('boom'));
    render(
      <MemoryRouter>
        <OwnerAgenda />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Impossible de charger vos conciergeries.')).toBeInTheDocument();
    expect(screen.queryByText("Vous n'avez pas encore de conciergerie.")).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Réessayer/ })).toBeInTheDocument();
  });
});
