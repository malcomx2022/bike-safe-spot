import { describe, it, expect } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { usePwaInstall } from './usePwaInstall';

describe('usePwaInstall', () => {
  it('starts with no install prompt available and not standalone (plain browser tab)', () => {
    const { result } = renderHook(() => usePwaInstall());
    expect(result.current.canPrompt).toBe(false);
    expect(result.current.isStandalone).toBe(false);
  });

  it('promptInstall reports "unavailable" when no beforeinstallprompt was captured', async () => {
    const { result } = renderHook(() => usePwaInstall());
    let outcome: string | undefined;
    await act(async () => {
      outcome = await result.current.promptInstall();
    });
    expect(outcome).toBe('unavailable');
  });

  it('exposes an install prompt after a beforeinstallprompt event fires', () => {
    const { result } = renderHook(() => usePwaInstall());
    act(() => {
      const e = new Event('beforeinstallprompt') as Event & { prompt?: () => Promise<void> };
      e.prompt = async () => {};
      Object.defineProperty(e, 'userChoice', { value: Promise.resolve({ outcome: 'accepted' }) });
      window.dispatchEvent(e);
    });
    expect(result.current.canPrompt).toBe(true);
  });
});
