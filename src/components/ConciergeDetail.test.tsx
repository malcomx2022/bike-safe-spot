import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { Concierge } from '@/hooks/useConcierges';
import ConciergeDetail from './ConciergeDetail';

const createReservation = vi.fn();
const getAvailability = vi.fn();
const config = vi.hoisted(() => ({ current: undefined as Record<string, unknown> | undefined }));

vi.mock('@/hooks/useConfig', () => ({ useConfig: () => config.current }));
vi.mock('@/hooks/useReservations', () => ({
  useReservations: () => ({ createReservation: (...a: unknown[]) => createReservation(...a) }),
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
  });

  it('propose le pass mensuel par défaut : 30 jours au tarif mensuel, puis le paiement', async () => {
    const user = userEvent.setup();
    renderDetail();

    expect(screen.getByRole('radio', { name: /Pass mensuel/ })).toBeChecked();
    expect(document.getElementById('end-date')).toBeNull();

    setDate('start-date', '2031-02-01T09:00');
    expect(await screen.findByText('25 €')).toBeInTheDocument();

    const submit = screen.getByRole('button', { name: 'Prendre ce pass' });
    await vi.waitFor(() => expect(submit).toBeEnabled());
    await user.click(submit);

    expect(createReservation).toHaveBeenCalledWith(
      expect.objectContaining({
        concierge_id: 'c1',
        start_date: '2031-02-01T09:00:00.000Z',
        end_date: '2031-03-03T09:00:00.000Z',
      }),
    );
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
