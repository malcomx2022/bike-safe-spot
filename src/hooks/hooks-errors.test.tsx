import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { ApiError } from '@/lib/api';

/**
 * Chaque hook de données doit distinguer « rien à montrer » de « je n'ai pas pu
 * savoir ». Les cas ci-dessous rendaient tous une absence de donnée qui se lisait
 * comme une affirmation : aucune conciergerie, aucun avis, aucune place libre.
 */

const listConcierges = vi.fn();
const listReviews = vi.fn();
const reviewStats = vi.fn();
const getAvailability = vi.fn();
const getAvailabilities = vi.fn();
const availabilityStreamAllUrl = vi.fn(() => 'http://api.test/stream');
const getCommissionSettings = vi.fn();
const adminCommissions = vi.fn();

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    api: {
      listConcierges: (...a: unknown[]) => listConcierges(...a),
      listReviews: (...a: unknown[]) => listReviews(...a),
      reviewStats: (...a: unknown[]) => reviewStats(...a),
      getAvailability: (...a: unknown[]) => getAvailability(...a),
      getAvailabilities: (...a: unknown[]) => getAvailabilities(...a),
      availabilityStreamAllUrl: () => availabilityStreamAllUrl(),
      getCommissionSettings: (...a: unknown[]) => getCommissionSettings(...a),
      adminCommissions: (...a: unknown[]) => adminCommissions(...a),
      commissionSettingsHistory: vi.fn().mockResolvedValue([]),
    },
  };
});
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'u1', email: 'u@example.com', role: 'cyclist' }, loading: false }),
}));

import { useConcierges } from './useConcierges';
import { useReviews } from './useReviews';
import { useAvailabilities } from './useAvailabilities';
import { useCommissions } from './useCommissions';

class FakeEventSource {
  addEventListener() {}
  close() {}
}

const wrapper = ({ children }: { children: ReactNode }) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
};

beforeEach(() => {
  for (const fn of [listConcierges, listReviews, reviewStats, getAvailability, getAvailabilities, getCommissionSettings, adminCommissions]) {
    fn.mockReset();
  }
  adminCommissions.mockResolvedValue({ commissions: [], total: 0, limit: 20, offset: 0, totals: { earned: 0, pending: 0, paid: 0, refunded: 0, platform_revenue: 0 }, counts: { all: 0, pending: 0, paid: 0, refunded: 0 } });
  vi.stubGlobal('EventSource', FakeEventSource);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useConcierges', () => {
  it('remonte l’échec au lieu de rendre une liste vide muette', async () => {
    listConcierges.mockRejectedValue(new ApiError(503, 'Service indisponible'));
    const { result } = renderHook(() => useConcierges(), { wrapper });

    // Le `retry` déclaré sur la requête l'emporte sur le défaut du client :
    // laisser à la seconde tentative le temps d'échouer à son tour.
    await waitFor(() => expect(result.current.error).toBe('Service indisponible'), { timeout: 10_000 });
    expect(result.current.concierges).toEqual([]);
    expect(typeof result.current.refetch).toBe('function');
  });

  it('s’arrête après deux tentatives', async () => {
    // Le défaut de react-query (4 tentatives, backoff exponentiel) laissait
    // l'utilisateur devant un chargement muet pendant une quinzaine de secondes.
    const client = new QueryClient();
    const withDefaults = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    listConcierges.mockRejectedValue(new ApiError(503, 'Service indisponible'));
    const { result } = renderHook(() => useConcierges(), { wrapper: withDefaults });

    await waitFor(() => expect(result.current.error).toBe('Service indisponible'), { timeout: 10_000 });
    expect(listConcierges).toHaveBeenCalledTimes(2);
  });

  it('n’invente pas d’erreur quand tout va bien', async () => {
    listConcierges.mockResolvedValue([{ id: 'c1', name: 'Abri' }]);
    const { result } = renderHook(() => useConcierges(), { wrapper });

    await waitFor(() => expect(result.current.concierges).toHaveLength(1));
    expect(result.current.error).toBeNull();
  });
});

describe('useReviews', () => {
  it('remonte l’échec au lieu d’annoncer zéro avis', async () => {
    // Une conciergerie notée 4,7/5 sur 3 avis s'affichait « Avis (0) ».
    listReviews.mockRejectedValue(new ApiError(503, 'Service indisponible'));
    reviewStats.mockRejectedValue(new ApiError(503, 'Service indisponible'));
    const { result } = renderHook(() => useReviews('c1'));

    await waitFor(() => expect(result.current.error).toBe('Service indisponible'));
    expect(result.current.reviews).toEqual([]);
    expect(result.current.totalReviews).toBe(0);
  });

  it('recharge les avis et la note ensemble', async () => {
    listReviews.mockRejectedValue(new ApiError(503, 'Service indisponible'));
    reviewStats.mockRejectedValue(new ApiError(503, 'Service indisponible'));
    const { result } = renderHook(() => useReviews('c1'));
    await waitFor(() => expect(result.current.error).not.toBeNull());

    listReviews.mockResolvedValue([{ id: 'rv1', rating: 5 }]);
    reviewStats.mockResolvedValue({ average: 4.7, count: 3 });
    await result.current.refetch();

    await waitFor(() => expect(result.current.error).toBeNull());
    expect(result.current.totalReviews).toBe(3);
    expect(result.current.averageRating).toBeCloseTo(4.7, 2);
  });
});

describe('useAvailabilities', () => {
  const window = { start: '2030-09-01T08:00:00.000Z', end: '2030-09-01T18:00:00.000Z' };

  it('marque un décompte inconnu, jamais zéro', async () => {
    // `setCounts({ [id]: 0 })` sur erreur affichait « Complet sur ce créneau »
    // pour une conciergerie dont toutes les places étaient libres.
    getAvailabilities.mockRejectedValue(new ApiError(503, 'Service indisponible'));
    const { result } = renderHook(() => useAvailabilities(['c1'], window));

    await waitFor(() => expect(result.current.counts).not.toBeNull());
    expect(result.current.counts!.c1).toBeNull();
    expect(result.current.counts!.c1).not.toBe(0);
  });

  it('rapporte un vrai zéro comme zéro', async () => {
    getAvailabilities.mockResolvedValue({ c1: { available: 0 } });
    const { result } = renderHook(() => useAvailabilities(['c1'], window));

    await waitFor(() => expect(result.current.counts?.c1).toBe(0));
  });
});

describe('useCommissions', () => {
  it('distingue un taux illisible d’un taux absent', async () => {
    getCommissionSettings.mockRejectedValue(new ApiError(503, 'Service indisponible'));
    const { result } = renderHook(() => useCommissions('admin'));

    await waitFor(() => expect(result.current.settingsError).toBe('Service indisponible'));
    expect(result.current.settings).toBeNull();
  });
});
