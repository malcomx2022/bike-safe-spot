import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { BlockDTO, ConciergeDTO, ReservationDTO } from '@/lib/apiTypes';
import { ApiError } from '@/lib/api';
import { Toaster } from '@/components/ui/toaster';
import OwnerAgenda from './OwnerAgenda';

const listMyConcierges = vi.fn();
const listReservations = vi.fn();
const reservationCounts = vi.fn();
const listBlocks = vi.fn();
const conciergeCalendarUrl = vi.fn();
const regenerateConciergeCalendarUrl = vi.fn();
const createBlock = vi.fn();
const deleteBlock = vi.fn();
const ownerCancelReservation = vi.fn();
const markNoShow = vi.fn();
const waiveOverstay = vi.fn();
const traceContactAttempt = vi.fn();

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'o1', email: 'owner@example.com', role: 'owner' },
    userRole: 'owner',
    loading: false,
    signOut: vi.fn(),
  }),
}));
// Réglages plateforme : barème de la pénalité annoncée à l'hôte avant qu'il annule.
vi.mock('@/hooks/useConfig', () => ({
  useConfig: () => ({ host_cancel_penalty_rate: 0.15, host_cancel_penalty_min: 10, host_cancel_penalty_max: 50 }),
}));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    api: {
      listMyConcierges: (...a: unknown[]) => listMyConcierges(...a),
      listReservations: (...a: unknown[]) => listReservations(...a),
      reservationCounts: (...a: unknown[]) => reservationCounts(...a),
      listBlocks: (...a: unknown[]) => listBlocks(...a),
      conciergeCalendarUrl: (...a: unknown[]) => conciergeCalendarUrl(...a),
      regenerateConciergeCalendarUrl: (...a: unknown[]) => regenerateConciergeCalendarUrl(...a),
      createBlock: (...a: unknown[]) => createBlock(...a),
      deleteBlock: (...a: unknown[]) => deleteBlock(...a),
      ownerCancelReservation: (...a: unknown[]) => ownerCancelReservation(...a),
      markNoShow: (...a: unknown[]) => markNoShow(...a),
      waiveOverstay: (...a: unknown[]) => waiveOverstay(...a),
      traceContactAttempt: (...a: unknown[]) => traceContactAttempt(...a),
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
  // Par défaut, la liste n'est pas tronquée : le serveur compte autant qu'il renvoie.
  reservationCounts.mockResolvedValue({ total: reservations.length, by_status: {}, limit: 500 });
  listBlocks.mockResolvedValue(opts.blocks ?? []);
  conciergeCalendarUrl.mockResolvedValue({ url: 'https://api.test/calendar.ics?token=old' });
  return render(
    <MemoryRouter>
      <OwnerAgenda />
      {/* `App.tsx` monte le Toaster : sans lui, le résultat d'une décision reste invisible. */}
      <Toaster />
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
    for (const fn of [listMyConcierges, listReservations, reservationCounts, listBlocks, conciergeCalendarUrl, regenerateConciergeCalendarUrl, createBlock, deleteBlock, ownerCancelReservation, markNoShow, waiveOverstay, traceContactAttempt]) {
      fn.mockReset();
    }
    reservationCounts.mockResolvedValue({ total: 0, by_status: {}, limit: 500 });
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
    expect(call).toMatchObject({ scope: 'owner', conciergeId: 'cs1', status: 'pending,confirmed,in_progress,completed' });
    // Le compte porte sur la même fenêtre que la liste.
    expect(reservationCounts.mock.calls.at(-1)![0]).toEqual(call);
    expect(screen.queryByText(/Agenda incomplet/)).not.toBeInTheDocument();
    expect(new Date(call.from)).toEqual(new Date(2030, 4, 1));
    expect(new Date(call.to)).toEqual(new Date(2030, 7, 1));
  });

  it('signale un agenda incomplet quand la liste du serveur est tronquée (Lot H)', async () => {
    reservationCounts.mockResolvedValueOnce({ total: 734, by_status: {}, limit: 500 });
    setup([reservation()]);
    expect(await screen.findByText(/Agenda incomplet : 1 réservations affichées sur 734/)).toBeInTheDocument();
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

  it('ignore la réponse d’un site quitté arrivée après celle du nouveau site (lot C)', async () => {
    const user = userEvent.setup();
    // Le chargement initial du site A reste en suspens jusqu'à ce que B ait répondu.
    let releaseA: (v: ReservationDTO[]) => void = () => {};
    listMyConcierges.mockResolvedValue([concierge(), concierge({ id: 'cs2', name: 'Conciergerie B' })]);
    listReservations.mockImplementation(({ conciergeId }: { conciergeId: string }) =>
      conciergeId === 'cs1' ? new Promise<ReservationDTO[]>((r) => (releaseA = r)) : Promise.resolve([]),
    );
    listBlocks.mockResolvedValue([]);
    conciergeCalendarUrl.mockImplementation((id: string) =>
      Promise.resolve({ url: `https://api.test/calendar.ics?token=${id === 'cs1' ? 'site-a' : 'site-b'}` }),
    );
    render(
      <MemoryRouter>
        <OwnerAgenda />
      </MemoryRouter>,
    );
    await user.click(await screen.findByRole('combobox', { name: 'Conciergerie' }));
    await user.click(await screen.findByRole('option', { name: /Conciergerie B/ }));
    expect(await screen.findByDisplayValue(/token=site-b/)).toBeInTheDocument();

    // La réponse de A arrive enfin : elle ne doit rien écrire.
    releaseA([reservation()]);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText('Jean Cycliste')).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue(/token=site-a/)).not.toBeInTheDocument();
    expect(screen.getByDisplayValue(/token=site-b/)).toBeInTheDocument();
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

  it('laisse l’hôte renoncer à un dépassement encore dû, motif à l’appui', async () => {
    const user = userEvent.setup();
    waiveOverstay.mockResolvedValue({});
    setup([reservation({ status: 'completed', overstay_amount: 6, overstay_hours: 3, overstay_status: 'pending' })]);

    await user.click((await screen.findAllByRole('button', { name: /Renoncer au dépassement de/ }))[0]);
    expect(screen.getByText(/n'aura plus rien à régler pour ce retard/)).toBeInTheDocument();
    await user.type(screen.getByLabelText('Motif'), 'Retard dû à notre fermeture');
    await user.click(screen.getByRole('button', { name: 'Renoncer au dépassement' }));

    await waitFor(() => expect(waiveOverstay).toHaveBeenCalledWith('r1', 'Retard dû à notre fermeture'));
    expect(await screen.findByText('Dépassement abandonné')).toBeInTheDocument();
  });

  it('ne propose pas de renoncer à un dépassement déjà réglé', async () => {
    setup([reservation({ status: 'completed', overstay_amount: 6, overstay_hours: 3, overstay_status: 'paid' })]);
    await cyclistRendered();
    expect(screen.queryByRole('button', { name: /Renoncer au dépassement/ })).not.toBeInTheDocument();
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

  describe("décisions de l'hôte", () => {
    it("annule une réservation avec un motif et annonce le remboursement", async () => {
      // 14 h → 16 h : pas encore commencée à midi.
      ownerCancelReservation.mockResolvedValue({ ...reservation(), refund_amount: 8, cancellation_fee: 0 });
      const user = userEvent.setup();
      setup([reservation({ start_date: at(14), end_date: at(16) })]);

      await user.click(await screen.findByRole('button', { name: 'Annuler la réservation de Jean Cycliste' }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText(/remboursé de tout ce qu'il a payé/)).toBeInTheDocument();

      // Sans motif, rien ne part.
      const confirm = within(dialog).getByRole('button', { name: 'Annuler la réservation' });
      expect(confirm).toBeDisabled();
      await user.type(within(dialog).getByLabelText("Motif de l'annulation"), 'Fermeture exceptionnelle');
      await user.click(confirm);

      expect(ownerCancelReservation).toHaveBeenCalledWith('r1', 'Fermeture exceptionnelle');
      expect(await screen.findByText(/8,00\s€ remboursé\(s\) au cycliste/)).toBeInTheDocument();
      // L'agenda est rechargé : la place libérée doit se voir.
      await waitFor(() => expect(listReservations).toHaveBeenCalledTimes(2));
    });

    it("annonce la pénalité avant l'annulation d'une réservation payée, pas d'une impayée", async () => {
      const user = userEvent.setup();
      setup([
        reservation({ id: 'r1', start_date: at(14), end_date: at(16), total_amount: 100 }),
        reservation({
          id: 'r2',
          start_date: at(15),
          end_date: at(17),
          status: 'pending',
          payment_status: 'pending',
          profiles: { id: 'c2', email: 'm@example.com', full_name: 'Marie Impayée', phone: null },
        } as Partial<ReservationDTO>),
      ]);

      await user.click(await screen.findByRole('button', { name: 'Annuler la réservation de Jean Cycliste' }));
      let dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText(/pénalité de 15,00\s€, déduite de vos prochains versements/)).toBeInTheDocument();
      await user.click(within(dialog).getByRole('button', { name: 'Retour' }));

      await user.click(screen.getByRole('button', { name: 'Annuler la réservation de Marie Impayée' }));
      dialog = await screen.findByRole('dialog');
      expect(within(dialog).queryByText(/pénalité/)).not.toBeInTheDocument();
    });

    it("propose la non-présentation une fois le délai de grâce passé", async () => {
      // 9 h → 11 h, il est midi : les 2 h de grâce sont écoulées.
      markNoShow.mockResolvedValue({ ...reservation(), refund_amount: 3, cancellation_fee: 5 });
      const user = userEvent.setup();
      setup([reservation({ no_show_contacts: 2 })]);
      expect(await screen.findByText(/Tentatives de contact : 2\/2\./)).toBeInTheDocument();

      await user.click(
        await screen.findByRole('button', { name: 'Déclarer la non-présentation de Jean Cycliste' }),
      );
      const dialog = await screen.findByRole('dialog');
      await user.type(within(dialog).getByLabelText('Ce que vous avez constaté'), 'Personne ne s\'est présenté');
      await user.click(within(dialog).getByRole('button', { name: 'Déclarer la non-présentation' }));

      // Sans photo : rien d'autre n'est envoyé (frais plafonnés côté serveur).
      expect(markNoShow).toHaveBeenCalledWith('r1', "Personne ne s'est présenté", null);
      expect(await screen.findByText(/5,00\s€ de frais retenus/)).toBeInTheDocument();
    });

    it("joint une photo facultative, seulement après l'attestation (Décision 2)", async () => {
      markNoShow.mockResolvedValue({ ...reservation(), refund_amount: 3, cancellation_fee: 5 });
      const user = userEvent.setup({ applyAccept: false });
      setup([reservation({ no_show_contacts: 2 })]);
      await user.click(
        await screen.findByRole('button', { name: 'Déclarer la non-présentation de Jean Cycliste' }),
      );
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText(/pas de personne, pas de plaque/)).toBeInTheDocument();
      expect(within(dialog).getByText(/Sans photo, les frais retenus sont limités à la première heure/)).toBeInTheDocument();
      await user.type(within(dialog).getByLabelText('Ce que vous avez constaté'), 'Place vide');
      const input = within(dialog).getByLabelText("Photo de l'emplacement vide");

      // Un format refusé est signalé et n'est pas retenu.
      await user.upload(input, new File(['gif'], 'p.gif', { type: 'image/gif' }));
      expect(within(dialog).getByRole('alert')).toHaveTextContent('JPEG ou PNG');

      const photo = new File(['jpeg'], 'constat.jpg', { type: 'image/jpeg' });
      await user.upload(input, photo);
      const confirm = within(dialog).getByRole('button', { name: 'Déclarer la non-présentation' });
      expect(confirm).toBeDisabled();
      await user.click(within(dialog).getByLabelText(/J'atteste que cette photo ne montre que l'emplacement/));
      expect(confirm).toBeEnabled();
      await user.click(confirm);
      expect(markNoShow).toHaveBeenCalledWith('r1', 'Place vide', photo);
    });

    it('exige deux tentatives de contact tracées avant la non-présentation (P1-11)', async () => {
      traceContactAttempt.mockResolvedValue({ id: 'k1', channel: 'sms', note: null, created_at: at(12), attempts: 1, required: 2 });
      const user = userEvent.setup();
      setup([reservation({ no_show_contacts: 0 })]);

      const noShow = await screen.findByRole('button', { name: 'Déclarer la non-présentation de Jean Cycliste' });
      expect(noShow).toBeDisabled();
      expect(screen.getByText(/Tentatives de contact : 0\/2 — à tracer/)).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Tracer une tentative de contact de Jean Cycliste' }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText(/La plateforme prévient le cycliste/)).toBeInTheDocument();
      await user.type(within(dialog).getByLabelText('Note (facultatif)'), 'Messagerie');
      await user.click(within(dialog).getByRole('button', { name: 'Tracer la tentative' }));

      expect(traceContactAttempt).toHaveBeenCalledWith('r1', { channel: 'email', note: 'Messagerie' });
      expect(await screen.findByText(/1 tentative\(s\) sur 2/)).toBeInTheDocument();
      await waitFor(() => expect(listReservations).toHaveBeenCalledTimes(2));
    });

    it("annonce la fin du délai de grâce au lieu d'un bouton voué au refus", async () => {
      // Commencée à 11 h : constatable à 13 h seulement.
      setup([reservation({ start_date: at(11), end_date: at(13) })]);

      expect(await screen.findByText(/Non-présentation constatable à partir du .*13:00/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /non-présentation/i })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Annuler la réservation de Jean Cycliste' })).toBeInTheDocument();
    });

    it("ne propose ni annulation ni non-présentation une fois le vélo déposé, ni l’une ni l’autre sur un pass", async () => {
      setup([
        reservation({ id: 'r1', status: 'in_progress' }),
        reservation({
          id: 'r2',
          pass_id: 'p1',
          profiles: { id: 'c2', email: 'm@example.com', full_name: 'Marie Pass', phone: null },
        } as Partial<ReservationDTO>),
      ]);

      await cyclistRendered();
      expect(screen.queryByRole('button', { name: /Jean Cycliste/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /non-présentation de Marie Pass/i })).not.toBeInTheDocument();
      // Lot A : une période de pass ne s'annule pas non plus (réglée par l'abonnement).
      expect(screen.queryByRole('button', { name: 'Annuler la réservation de Marie Pass' })).not.toBeInTheDocument();
    });

    it("garde la fenêtre ouverte et affiche le refus du serveur", async () => {
      ownerCancelReservation.mockRejectedValue(new ApiError(409, "Cette réservation ne peut plus être annulée par l'hôte"));
      const user = userEvent.setup();
      setup([reservation({ start_date: at(14), end_date: at(16) })]);

      await user.click(await screen.findByRole('button', { name: 'Annuler la réservation de Jean Cycliste' }));
      const dialog = await screen.findByRole('dialog');
      await user.type(within(dialog).getByLabelText("Motif de l'annulation"), 'Travaux');
      await user.click(within(dialog).getByRole('button', { name: 'Annuler la réservation' }));

      expect(await screen.findByText("Cette réservation ne peut plus être annulée par l'hôte")).toBeInTheDocument();
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });
  });
});
