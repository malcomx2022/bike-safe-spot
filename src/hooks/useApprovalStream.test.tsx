import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ApiError } from '@/lib/api';

const approvalsStreamTicket = vi.fn();
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    api: {
      approvalsStreamTicket: () => approvalsStreamTicket(),
      approvalsStreamUrl: (t: string) => `http://api/stream?ticket=${t}`,
    },
  };
});

import { useApprovalStream, APPROVAL_STREAM_RETRY_MIN_MS } from './useApprovalStream';

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  url: string;
  closed = false;
  onerror: (() => void) | null = null;
  listeners: Record<string, ((ev: { data: string }) => void)[]> = {};
  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }
  addEventListener(type: string, fn: (ev: { data: string }) => void) {
    (this.listeners[type] ??= []).push(fn);
  }
  emit(type: string, data = '{}') {
    for (const fn of this.listeners[type] ?? []) fn({ data });
  }
  close() {
    this.closed = true;
  }
}

const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

describe('useApprovalStream', () => {
  let n = 0;
  beforeEach(() => {
    vi.useFakeTimers();
    FakeEventSource.instances = [];
    n = 0;
    approvalsStreamTicket.mockReset();
    approvalsStreamTicket.mockImplementation(async () => ({ ticket: `t${++n}` }));
    vi.stubGlobal('EventSource', FakeEventSource);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('relaie les événements du flux', async () => {
    const onChange = vi.fn();
    renderHook(() => useApprovalStream(onChange));
    await flush();
    const es = FakeEventSource.instances[0];
    es.emit('ready');
    es.emit('changed', JSON.stringify({ concierge_id: 'c1', owner_id: 'o1', approval_status: 'approved' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ concierge_id: 'c1', owner_id: 'o1', approval_status: 'approved' });
  });

  it('après une coupure, rouvre avec un nouveau ticket et demande un rechargement', async () => {
    const onChange = vi.fn();
    renderHook(() => useApprovalStream(onChange));
    await flush();
    const first = FakeEventSource.instances[0];
    first.emit('ready');
    expect(onChange).not.toHaveBeenCalled();

    first.onerror?.();
    expect(first.closed).toBe(true); // pas de reconnexion native avec le ticket consommé
    await act(async () => { vi.advanceTimersByTime(APPROVAL_STREAM_RETRY_MIN_MS); });
    await flush();

    expect(approvalsStreamTicket).toHaveBeenCalledTimes(2);
    const second = FakeEventSource.instances[1];
    expect(second.url).toContain('ticket=t2');
    second.emit('ready');
    expect(onChange).toHaveBeenCalledWith(null); // événements manqués : recharger
  });

  it('réessaie si le ticket échoue faute de réseau, s’arrête sur un refus de session', async () => {
    approvalsStreamTicket.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const { unmount } = renderHook(() => useApprovalStream(vi.fn()));
    await flush();
    expect(FakeEventSource.instances).toHaveLength(0);
    await act(async () => { vi.advanceTimersByTime(APPROVAL_STREAM_RETRY_MIN_MS); });
    await flush();
    expect(FakeEventSource.instances).toHaveLength(1);
    unmount();

    approvalsStreamTicket.mockReset();
    approvalsStreamTicket.mockRejectedValue(new ApiError(401, 'Session invalide'));
    renderHook(() => useApprovalStream(vi.fn()));
    await flush();
    await act(async () => { vi.advanceTimersByTime(60_000); });
    await flush();
    expect(approvalsStreamTicket).toHaveBeenCalledTimes(1);
  });

  it('ne se reconnecte plus après le démontage', async () => {
    const { unmount } = renderHook(() => useApprovalStream(vi.fn()));
    await flush();
    const es = FakeEventSource.instances[0];
    es.onerror?.();
    unmount();
    await act(async () => { vi.advanceTimersByTime(60_000); });
    await flush();
    expect(approvalsStreamTicket).toHaveBeenCalledTimes(1);
  });
});
