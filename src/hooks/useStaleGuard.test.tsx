import { describe, it, expect } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useStaleGuard } from './useStaleGuard';

describe('useStaleGuard', () => {
  it('rend périmée toute requête dès qu’une plus récente est ouverte', () => {
    const { result, rerender } = renderHook(() => useStaleGuard());
    const first = result.current();
    expect(first()).toBe(false);
    rerender();
    const second = result.current();
    expect(first()).toBe(true);
    expect(second()).toBe(false);
  });
});
