import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { Concierge } from '@/hooks/useConcierges';
import ConciergeDetail from './ConciergeDetail';

const createReservation = vi.fn();
const getAvailability = vi.fn();
const subscribePass = vi.fn();
const toast = vi.fn();
const auth = vi.hoisted(() => ({ user: { id: 'u1' } as { id: string } | null }));
const config = vi.hoisted(() => ({ current: undefined as Record<string, unknown> | undefined }));

vi.mock('@/hooks/useConfig', () => ({ useConfig: () => config.current }));
vi.mock('@/hooks/useReservations', () => ({
  useReservations: () => ({ createReservation: (...a: unknown[]) => createReservation(...a) }),
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: auth.user }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));
// Le formulaire de carte Stripe est remplacé par deux boutons : payer, fermer.
vi.mock('@/components/StripePaymentDialog', () => ({
  StripePaymentDialog: (p: { amountLabel: string; onPaid: () => void; onOpenChange: (o: boolean) => void }) => (
    <div role="dialog" aria-label="Paiement">
      <button onClick={() => p.onPaid()}>Payer {p.amountLabel}</button>
      <button onClick={() => p.onOpenChange(false)}>Fermer le paiement</button>
    </div>
  ),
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

// jsdom n'implémente pas EventSource (flux SSE de disponibilité).
class FakeEventSource {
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
        <Route path="/mon-pass" element={<p>Page mon pass</p>} />
      </Routes>
    </MemoryRouter>,
  );

const setDate = (id: string, value: string) =>
  fireEvent.change(document.getElementById(id)!, { target: { value } });

describe('ConciergeDetail', () => {
  beforeEach(() => {
    vi.stubGlobal('EventSource', FakeEventSource);
    config.current = undefined;
    onClose.mockReset();
    createReservation.mockReset().mockResolvedValue({ data: { id: 'r1' }, error: null });
    getAvailability.mockReset().mockResolvedValue({ available: 2 });
    auth.user = { id: 'u1' };
    toast.mockReset();
    subscribePass.mockReset().mockResolvedValue({
      pass: { id: 'p1', status: 'pending' },
      client_secret: 'cs_test',
      publishable_key: 'pk_test',
      amount: 25,
    });
  });

  it('pass mensuel par défaut : abonnement sans date, payé par carte, puis « Mon pass »', async () => {
    const user = userEvent.setup();
    renderDetail();

    expect(screen.getByRole('radio', { name: /Pass mensuel/ })).toBeChecked();
    // Un abonnement commence au paiement : ni date de début ni date de fin à saisir.
    expect(document.getElementById('start-date')).toBeNull();
    expect(document.getElementById('end-date')).toBeNull();
    expect(screen.getByText(/se renouvelle automatiquement chaque mois/)).toBeInTheDocument();
    expect(await screen.findByText('25 €')).toBeInTheDocument();

    const submit = screen.getByRole('button', { name: 'Prendre ce pass' });
    await vi.waitFor(() => expect(submit).toBeEnabled());
    await user.click(submit);

    expect(subscribePass).toHaveBeenCalledWith({ plan_code: 'monthly', concierge_id: 'c1' });
    expect(createReservation).not.toHaveBeenCalled();
    // Le montant à payer est celui renvoyé par le serveur.
    await user.click(await screen.findByRole('button', { name: /Payer 25,00\s€/ }));
    expect(await screen.findByText('Page mon pass')).toBeInTheDocument();
  });

  it('pass annuel : dix mensualités, souscrit avec la formule annuelle', async () => {
    subscribePass.mockResolvedValue({ pass: { id: 'p1', status: 'active' }, client_secret: null, publishable_key: null, amount: 250 });
    const user = userEvent.setup();
    renderDetail();

    await user.click(screen.getByRole('radio', { name: /Pass annuel/ }));
    expect(await screen.findByText('250 €')).toBeInTheDocument();
    expect(screen.getByText(/chaque année/)).toBeInTheDocument();

    const submit = screen.getByRole('button', { name: 'Prendre ce pass' });
    await vi.waitFor(() => expect(submit).toBeEnabled());
    await user.click(submit);

    expect(subscribePass).toHaveBeenCalledWith({ plan_code: 'yearly', concierge_id: 'c1' });
    // Sans formulaire de carte (mode mock), direction « Mon pass ».
    expect(await screen.findByText('Page mon pass')).toBeInTheDocument();
  });

  it('paiement fermé sans payer : renvoie vers « Mon pass », où la demande s’annule', async () => {
    const user = userEvent.setup();
    renderDetail();
    const submit = screen.getByRole('button', { name: 'Prendre ce pass' });
    await vi.waitFor(() => expect(submit).toBeEnabled());
    await user.click(submit);

    await user.click(await screen.findByRole('button', { name: 'Fermer le paiement' }));
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Paiement non finalisé' }));
    expect(await screen.findByText('Page mon pass')).toBeInTheDocument();
  });

  it('refus du serveur (pass déjà en cours) : le message est affiché, rien ne s’ouvre', async () => {
    const { ApiError } = await import('@/lib/api');
    subscribePass.mockRejectedValue(new ApiError(409, 'Vous avez déjà un pass en cours sur ce site'));
    const user = userEvent.setup();
    renderDetail();
    const submit = screen.getByRole('button', { name: 'Prendre ce pass' });
    await vi.waitFor(() => expect(submit).toBeEnabled());
    await user.click(submit);

    await vi.waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({ description: 'Vous avez déjà un pass en cours sur ce site' }),
      ),
    );
    expect(screen.queryByRole('dialog', { name: 'Paiement' })).toBeNull();
  });

  it('visiteur non connecté : pas de souscription', async () => {
    auth.user = null;
    const user = userEvent.setup();
    renderDetail();
    const submit = screen.getByRole('button', { name: 'Prendre ce pass' });
    await vi.waitFor(() => expect(submit).toBeEnabled());
    await user.click(submit);
    expect(subscribePass).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Non authentifié' }));
  });

  it('pass journée : réservation de 24 h, puis le paiement', async () => {
    const user = userEvent.setup();
    renderDetail();

    await user.click(screen.getByRole('radio', { name: /Pass journée/ }));
    expect(document.getElementById('end-date')).toBeNull();
    setDate('start-date', '2031-02-01T09:00');
    expect(await screen.findByText('8 €')).toBeInTheDocument();

    const submit = screen.getByRole('button', { name: 'Prendre ce pass' });
    await vi.waitFor(() => expect(submit).toBeEnabled());
    await user.click(submit);

    expect(createReservation).toHaveBeenCalledWith(
      expect.objectContaining({
        concierge_id: 'c1',
        start_date: '2031-02-01T09:00:00.000Z',
        end_date: '2031-02-02T09:00:00.000Z',
      }),
    );
    expect(subscribePass).not.toHaveBeenCalled();
    expect(await screen.findByText('Page paiements')).toBeInTheDocument();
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

  it('se ferme avec Échap', () => {
    renderDetail();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });
});
