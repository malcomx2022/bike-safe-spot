import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { useReservations } from './useReservations';

const toast = vi.fn();
const listReservations = vi.fn();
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
