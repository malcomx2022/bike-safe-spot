import { renderHook, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const getAvailabilities = vi.fn();
const getAvailability = vi.fn();
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    api: {
      getAvailabilities: (...a: unknown[]) => getAvailabilities(...a),
      getAvailability: (...a: unknown[]) => getAvailability(...a),
      availabilityStreamAllUrl: () => 'http://api/stream',
    },
  };
});

import { useAvailabilities } from './useAvailabilities';
import { AVAILABILITY_BATCH_MAX } from '@/lib/api';

class FakeEventSource {
  static last: FakeEventSource;
  onerror: (() => void) | null = null;
  onopen: (() => void) | null = null;
  listeners: Record<string, ((ev: { data: string }) => void)[]> = {};
  constructor() {
    FakeEventSource.last = this;
  }
  addEventListener(type: string, fn: (ev: { data: string }) => void) {
    (this.listeners[type] ??= []).push(fn);
  }
  emit(type: string, data: string) {
    for (const fn of this.listeners[type] ?? []) fn({ data });
  }
  close() {}
}

const win = { start: '2030-09-01T08:00:00.000Z', end: '2030-09-01T18:00:00.000Z' };

describe('useAvailabilities', () => {
  beforeEach(() => {
    getAvailabilities.mockReset();
    getAvailability.mockReset();
    vi.stubGlobal('EventSource', FakeEventSource);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('charge toute la liste en une requête ; un site absent de la réponse est inconnu', async () => {
    getAvailabilities.mockResolvedValue({ a: { available: 3 }, b: { available: 0 } });
    const { result } = renderHook(() => useAvailabilities(['a', 'b', 'c'], win));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(getAvailabilities).toHaveBeenCalledTimes(1);
    expect(getAvailabilities).toHaveBeenCalledWith(['a', 'b', 'c'], win.start, win.end);
    expect(getAvailability).not.toHaveBeenCalled();
    expect(result.current.counts).toEqual({ a: 3, b: 0, c: null });
  });

  it('découpe une longue liste en paquets bornés', async () => {
    const ids = Array.from({ length: AVAILABILITY_BATCH_MAX + 5 }, (_, i) => `s${i}`);
    getAvailabilities.mockImplementation(async (chunk: string[]) =>
      Object.fromEntries(chunk.map((id) => [id, { available: 1 }])),
    );
    const { result } = renderHook(() => useAvailabilities(ids, win));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(getAvailabilities).toHaveBeenCalledTimes(2);
    expect(getAvailabilities.mock.calls[0][0]).toHaveLength(AVAILABILITY_BATCH_MAX);
    expect(getAvailabilities.mock.calls[1][0]).toHaveLength(5);
    expect(Object.keys(result.current.counts!)).toHaveLength(ids.length);
  });

  it('relit seulement le site signalé, et tout après une reconnexion', async () => {
    getAvailabilities.mockResolvedValue({ a: { available: 3 }, b: { available: 2 } });
    getAvailability.mockResolvedValue({ available: 1 });
    const { result } = renderHook(() => useAvailabilities(['a', 'b'], win));
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => FakeEventSource.last.emit('changed', JSON.stringify({ concierge_id: 'a' })));
    await waitFor(() => expect(result.current.counts!.a).toBe(1));
    expect(getAvailability).toHaveBeenCalledWith('a', win.start, win.end);
    expect(getAvailabilities).toHaveBeenCalledTimes(1);

    // Première ouverture : rien à rattraper.
    act(() => FakeEventSource.last.onopen?.());
    expect(getAvailabilities).toHaveBeenCalledTimes(1);

    // Coupure puis réouverture : des événements ont pu être perdus.
    getAvailabilities.mockResolvedValue({ a: { available: 0 }, b: { available: 0 } });
    act(() => FakeEventSource.last.onerror?.());
    act(() => FakeEventSource.last.onopen?.());
    await waitFor(() => expect(result.current.counts).toEqual({ a: 0, b: 0 }));
    expect(getAvailabilities).toHaveBeenCalledTimes(2);
  });

  it('efface les décomptes du créneau précédent dès qu’on en change (Lot H)', async () => {
    getAvailabilities.mockResolvedValueOnce({ a: { available: 3 } });
    const { result, rerender } = renderHook(({ w }) => useAvailabilities(['a'], w), { initialProps: { w: win } });
    await waitFor(() => expect(result.current.counts).toEqual({ a: 3 }));

    // Réponse du nouveau créneau en attente : rien du créneau précédent ne reste affiché.
    let release: (v: Record<string, { available: number }>) => void = () => {};
    getAvailabilities.mockReturnValueOnce(new Promise((r) => (release = r)));
    const next = { start: '2030-09-02T08:00:00.000Z', end: '2030-09-02T18:00:00.000Z' };
    rerender({ w: next });
    await waitFor(() => expect(result.current.loading).toBe(true));
    expect(result.current.counts).toBeNull();

    act(() => release({ a: { available: 0 } }));
    await waitFor(() => expect(result.current.counts).toEqual({ a: 0 }));
  });
});
