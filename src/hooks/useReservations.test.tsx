import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { useReservations } from './useReservations';

const toast = vi.fn();
const listReservations = vi.fn();
const reservationCounts = vi.fn();
const cancelReservation = vi.fn();
const user = { id: 'u1', email: 'c@example.com', role: 'cyclist' };

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    api: {
      listReservations: (...a: unknown[]) => listReservations(...a),
      reservationCounts: (...a: unknown[]) => reservationCounts(...a),
      cancelReservation: (...a: unknown[]) => cancelReservation(...a),
    },
  };
});

// Intl sépare le nombre du symbole par une espace insécable : on la normalise.
const text = (s: string) => s.replace(/\u00a0|\u202f/g, ' ');

describe('useReservations — annulation (lot C)', () => {
  beforeEach(() => {
    toast.mockReset();
    listReservations.mockReset().mockResolvedValue([]);
    reservationCounts.mockReset().mockResolvedValue({ total: 0, by_status: {}, limit: 500 });
    cancelReservation.mockReset();
  });

  it('annonce le remboursement en euros à la française', async () => {
    cancelReservation.mockResolvedValue({ refund_amount: 12.5, cancellation_fee: 2.5 });
    const { result } = renderHook(() => useReservations());
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(() => result.current.cancelReservation('r1'));

    const { description } = toast.mock.calls.at(-1)![0] as { description: string };
    // L'ancien message affichait « 12.5€ ».
    expect(text(description)).toBe("Remboursement de 12,50 € (frais d'annulation retenus : 2,50 €).");
  });

  it('annonce un remboursement intégral au même format', async () => {
    cancelReservation.mockResolvedValue({ refund_amount: 8, cancellation_fee: 0 });
    const { result } = renderHook(() => useReservations());
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(() => result.current.cancelReservation('r1'));
    const { description } = toast.mock.calls.at(-1)![0] as { description: string };
    expect(text(description)).toBe('Remboursement intégral de 8,00 €.');
  });
});

describe('useReservations — pagination (lot J)', () => {
  const row = (id: string) => ({ id, status: 'confirmed' }) as never;

  beforeEach(() => {
    toast.mockReset();
    listReservations.mockReset();
    reservationCounts.mockReset();
  });

  it('charge une page, lit le total en base, puis ajoute la suite sans doublon', async () => {
    listReservations.mockResolvedValueOnce([row('a'), row('b')]).mockResolvedValueOnce([row('b'), row('c')]);
    reservationCounts.mockResolvedValue({ total: 3, by_status: { confirmed: 3 }, limit: 500 });
    const { result } = renderHook(() => useReservations());
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(listReservations).toHaveBeenCalledWith({ scope: 'mine', limit: 100 });
    expect(result.current.total).toBe(3);
    expect(result.current.hasMore).toBe(true);

    await act(() => result.current.loadMore());
    expect(listReservations).toHaveBeenLastCalledWith({ scope: 'mine', limit: 100, offset: 2 });
    expect(result.current.reservations.map((r) => r.id)).toEqual(['a', 'b', 'c']);
    expect(result.current.hasMore).toBe(false);
  });

  it('signale l’échec de la page suivante sans effacer ce qui est affiché', async () => {
    listReservations.mockResolvedValueOnce([row('a')]).mockRejectedValueOnce(new Error('réseau'));
    reservationCounts.mockResolvedValue({ total: 2, by_status: { confirmed: 2 }, limit: 500 });
    const { result } = renderHook(() => useReservations());
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(() => result.current.loadMore());
    expect(result.current.reservations.map((r) => r.id)).toEqual(['a']);
    expect(result.current.loadingMore).toBe(false);
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'destructive', title: 'Chargement impossible' }));
  });
});
