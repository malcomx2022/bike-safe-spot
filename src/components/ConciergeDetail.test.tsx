import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { Concierge } from '@/hooks/useConcierges';
import ConciergeDetail from './ConciergeDetail';

const createReservation = vi.fn();
const subscribePass = vi.fn();
const getAvailability = vi.fn();
const config = vi.hoisted(() => ({ current: undefined as Record<string, unknown> | undefined }));
const auth = vi.hoisted(() => ({
  current: { user: { id: 'u1', email: 'c@x.fr', role: 'cyclist' } as unknown, userRole: 'cyclist' as string | null, loading: false },
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth.current }));

vi.mock('@/hooks/useConfig', () => ({ useConfig: () => config.current }));
const useReservationsArgs = vi.fn();
vi.mock('@/hooks/useReservations', () => ({
  useReservations: (...args: unknown[]) => {
    useReservationsArgs(...args);
    return { createReservation: (...a: unknown[]) => createReservation(...a) };
  },
}));
vi.mock('@/hooks/useReviews', () => ({
  useReviews: () => ({ reviews: [], averageRating: 0, totalReviews: 0, loading: false, error: null, refetch: vi.fn() }),
}));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    assetUrl: (p: string) => p,
    api: {
      getAvailability: (...a: unknown[]) => getAvailability(...a),
      subscribePass: (...a: unknown[]) => subscribePass(...a),
      availabilityStreamUrl: () => 'http://localhost/stream',
    },
  };
});

// Stripe.js n'est pas chargé en test : le dialogue de paiement est remplacé par un témoin.
vi.mock('@/components/StripePaymentDialog', () => ({
  StripePaymentDialog: ({ amountLabel }: { amountLabel: string }) => <p>Paiement Stripe {amountLabel}</p>,
}));

// jsdom n'implémente pas EventSource (flux SSE de disponibilité).
class FakeEventSource {
  static last: FakeEventSource | null = null;
  onerror: (() => void) | null = null;
  onopen: (() => void) | null = null;
  constructor() {
    FakeEventSource.last = this;
  }
  addEventListener() {}
  close() {}
}

const site = (over: Partial<Concierge> = {}) =>
  ({
    id: 'c1',
    name: 'Abri Part-Dieu',
    address: '1 rue Test',
    city: 'Lyon',
    hourly_rate: 2,
    daily_rate: 8,
    weekly_rate: null,
    monthly_rate: 25,
    capacity: 3,
    amenities: [],
    images: [],
    cancellation_cutoff_hours: 24,
    cancellation_fee_rate: 0,
    ...over,
  }) as Concierge;

const onClose = vi.fn();
const renderDetail = (concierge = site()) =>
  render(
    <MemoryRouter>
      <Routes>
        <Route path="/" element={<ConciergeDetail concierge={concierge} onClose={onClose} />} />
        <Route path="/payments" element={<p>Page paiements</p>} />
        <Route path="/passes" element={<p>Page mes pass</p>} />
        <Route path="/auth" element={<p>Page connexion</p>} />
      </Routes>
    </MemoryRouter>,
  );

const setDate = (id: string, value: string) =>
  fireEvent.change(document.getElementById(id)!, { target: { value } });

describe('ConciergeDetail', () => {
  beforeEach(() => {
    vi.stubGlobal('EventSource', FakeEventSource);
    config.current = undefined;
    auth.current = { user: { id: 'u1', email: 'c@x.fr', role: 'cyclist' }, userRole: 'cyclist', loading: false };
    onClose.mockReset();
    createReservation.mockReset().mockResolvedValue({ data: { id: 'r1' }, error: null });
    getAvailability.mockReset().mockResolvedValue({ available: 2 });
    subscribePass
      .mockReset()
      .mockResolvedValue({ pass: { id: 'p1' }, client_secret: null, publishable_key: null, amount: 25 });
  });

  it('propose le pass mensuel par défaut : un abonnement sans date, au tarif mensuel', async () => {
    const user = userEvent.setup();
    renderDetail();

    expect(screen.getByRole('radio', { name: /Pass mensuel/ })).toBeChecked();
    // L'abonnement démarre au paiement : aucune date à choisir.
    expect(document.getElementById('start-date')).toBeNull();
    expect(await screen.findByText(/^25,00\s€$/)).toBeInTheDocument();
    // Lot AM (L221-25) : la demande de démarrage immédiat n'est pas pré-cochée et conditionne l'envoi.
    expect(screen.getByRole('checkbox', { name: /commence dès le paiement/ })).not.toBeChecked();
    expect(screen.getByText(/14 jours après la souscription pour vous rétracter/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Souscrire ce pass' })).toBeDisabled();

    await user.click(screen.getByRole('checkbox', { name: /commence dès le paiement/ }));
    const submit = screen.getByRole('button', { name: 'Souscrire ce pass' });
    await vi.waitFor(() => expect(submit).toBeEnabled());
    await user.click(submit);

    expect(subscribePass).toHaveBeenCalledWith('monthly', 'c1', true);
    expect(createReservation).not.toHaveBeenCalled();
    expect(await screen.findByText('Page mes pass')).toBeInTheDocument(); // mode mock : déjà actif
  });

  it('propose le pass annuel à 10 × le tarif mensuel', async () => {
    const user = userEvent.setup();
    renderDetail();
    await user.click(screen.getByRole('radio', { name: /Pass annuel/ }));
    expect(await screen.findByText(/^250,00\s€$/)).toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: /commence dès le paiement/ }));
    const submit = screen.getByRole('button', { name: 'Souscrire ce pass' });
    await vi.waitFor(() => expect(submit).toBeEnabled());
    await user.click(submit);
    expect(subscribePass).toHaveBeenCalledWith('yearly', 'c1', true);
  });

  it('avec Stripe, ouvre le paiement de la première facture au lieu de quitter la fiche', async () => {
    subscribePass.mockResolvedValueOnce({ pass: { id: 'p1' }, client_secret: 'cs_x', publishable_key: 'pk_x', amount: 25 });
    const user = userEvent.setup();
    renderDetail();
    await user.click(screen.getByRole('checkbox', { name: /commence dès le paiement/ }));
    const submit = screen.getByRole('button', { name: 'Souscrire ce pass' });
    await vi.waitFor(() => expect(submit).toBeEnabled());
    await user.click(submit);
    expect(await screen.findByText(/Paiement Stripe/)).toBeInTheDocument();
    expect(screen.queryByText('Page mes pass')).not.toBeInTheDocument();
  });

  it('le pass journée reste une réservation de 24 h, réglée ensuite', async () => {
    const user = userEvent.setup();
    renderDetail();
    await user.click(screen.getByRole('radio', { name: /Pass journée/ }));
    setDate('start-date', '2031-02-01T09:00');
    expect(await screen.findByText(/^8,00\s€$/)).toBeInTheDocument();
    // Lot AM (L221-28 12°) : l'exclusion du droit de rétractation est dite avant la réservation.
    expect(screen.getByText(/n’ouvre pas de droit de rétractation \(article L221-28 12°/)).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /commence dès le paiement/ })).toBeNull();

    const submit = screen.getByRole('button', { name: 'Prendre ce pass' });
    await vi.waitFor(() => expect(submit).toBeEnabled());
    await user.click(submit);
    expect(createReservation).toHaveBeenCalledWith(
      expect.objectContaining({ start_date: '2031-02-01T09:00:00.000Z', end_date: '2031-02-02T09:00:00.000Z' }),
    );
    expect(await screen.findByText('Page paiements')).toBeInTheDocument();
  });

  it('lot U : sur mesure, la réservation enchaîne sur le paiement, sans charger la liste du cycliste', async () => {
    const user = userEvent.setup();
    renderDetail();
    expect(useReservationsArgs).toHaveBeenCalledWith({ load: false });
    await user.click(screen.getByRole('radio', { name: /Sur mesure/ }));
    setDate('start-date', '2031-02-01T09:00');
    setDate('end-date', '2031-02-01T11:00');
    const submit = screen.getByRole('button', { name: 'Réserver maintenant' });
    await vi.waitFor(() => expect(submit).toBeEnabled());
    await user.click(submit);
    expect(createReservation).toHaveBeenCalled();
    // Avant le lot U : la fiche se fermait, sans invitation à payer (annulée au bout de 30 min).
    expect(await screen.findByText('Page paiements')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('lot U : relit la disponibilité du créneau après une reconnexion du flux', async () => {
    const user = userEvent.setup();
    renderDetail();
    await user.click(screen.getByRole('radio', { name: /Sur mesure/ }));
    setDate('start-date', '2031-02-01T09:00');
    setDate('end-date', '2031-02-01T11:00');
    await vi.waitFor(() => expect(getAvailability).toHaveBeenCalled());
    const before = getAvailability.mock.calls.length;
    const es = FakeEventSource.last!;
    // Une simple ouverture ne relit rien ; une ouverture après coupure, si.
    es.onopen?.();
    expect(getAvailability.mock.calls.length).toBe(before);
    es.onerror?.();
    es.onopen?.();
    await vi.waitFor(() => expect(getAvailability.mock.calls.length).toBe(before + 1));
  });

  it('sans tarif mensuel, ne propose pas de pass mensuel et laisse les dates libres', () => {
    renderDetail(site({ monthly_rate: null }));
    expect(screen.queryByRole('radio', { name: /Pass mensuel/ })).toBeNull();
    expect(screen.getByRole('radio', { name: /Sur mesure/ })).toBeChecked();
    expect(document.getElementById('end-date')).not.toBeNull();
  });

  it('pass désactivé : plus de choix de formule, réservation sur mesure', () => {
    config.current = { passes_enabled: false, hourly_enabled: true };
    renderDetail();
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(document.getElementById('end-date')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Réserver maintenant' })).toBeInTheDocument();
  });

  it('accès à l’heure désactivé : refuse moins de 24 h avant tout envoi', async () => {
    config.current = { passes_enabled: true, hourly_enabled: false };
    const user = userEvent.setup();
    renderDetail();

    expect(screen.queryByText('Tarif horaire')).toBeNull();
    await user.click(screen.getByRole('radio', { name: /Sur mesure/ }));
    setDate('start-date', '2031-02-01T09:00');
    setDate('end-date', '2031-02-01T11:00');

    expect(screen.getByRole('alert')).toHaveTextContent(/moins de 24 h/);
    expect(screen.getByRole('button', { name: 'Réserver maintenant' })).toBeDisabled();
    expect(createReservation).not.toHaveBeenCalled();
  });

  it('refuse un début déjà passé avant tout envoi', async () => {
    const user = userEvent.setup();
    renderDetail();
    await user.click(screen.getByRole('radio', { name: /Sur mesure/ }));
    expect(document.getElementById('start-date')).toHaveAttribute('min');
    setDate('start-date', '2020-02-01T09:00');
    setDate('end-date', '2020-02-01T11:00');

    expect(screen.getByRole('alert')).toHaveTextContent(/déjà passé/);
    expect(screen.getByRole('button', { name: 'Réserver maintenant' })).toBeDisabled();
    expect(createReservation).not.toHaveBeenCalled();
  });

  it('se ferme avec Échap', () => {
    renderDetail();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });

  it('ne se ferme pas avec Échap pendant le paiement (Lot H)', async () => {
    // Échap visait la fenêtre de paiement : fermer la fiche démontait l'étape de paiement.
    subscribePass.mockResolvedValueOnce({ pass: { id: 'p1' }, client_secret: 'cs_x', publishable_key: 'pk_x', amount: 25 });
    const user = userEvent.setup();
    renderDetail();
    await user.click(screen.getByRole('checkbox', { name: /commence dès le paiement/ }));
    const submit = screen.getByRole('button', { name: 'Souscrire ce pass' });
    await vi.waitFor(() => expect(submit).toBeEnabled());
    await user.click(submit);
    expect(await screen.findByText(/^Paiement Stripe 25,00\s€$/)).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText(/Paiement Stripe/)).toBeInTheDocument();
  });

  it('prend le focus à l’ouverture, le garde dans le modal, puis le rend à son déclencheur', async () => {
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();

    const { unmount } = renderDetail();
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveFocus();

    // Maj+Tab depuis l'entrée du modal mène au dernier élément, Tab en repart vers le premier.
    const user = userEvent.setup();
    await user.tab({ shift: true });
    const last = document.activeElement as HTMLElement;
    expect(dialog).toContainElement(last);
    expect(last).not.toBe(dialog);
    await user.tab();
    expect(screen.getByRole('button', { name: 'Fermer' })).toHaveFocus();

    unmount();
    expect(opener).toHaveFocus();
    opener.remove();
  });

  it('lot AF (F2) — un visiteur est invité à se connecter, sans formulaire', async () => {
    auth.current = { user: null, userRole: null, loading: false };
    const user = userEvent.setup();
    renderDetail();
    expect(screen.queryByRole('button', { name: 'Souscrire ce pass' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Se connecter pour réserver' }));
    expect(await screen.findByText('Page connexion')).toBeInTheDocument();
  });

  it('lot AF (F2) — un hôte ne voit pas le formulaire que le serveur refuserait', () => {
    auth.current = { user: { id: 'o1', email: 'o@x.fr', role: 'owner' }, userRole: 'owner', loading: false };
    renderDetail();
    expect(screen.queryByRole('button', { name: 'Souscrire ce pass' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Se connecter pour réserver' })).not.toBeInTheDocument();
    expect(screen.getByText(/réservée aux comptes cyclistes/)).toBeInTheDocument();
  });
});
