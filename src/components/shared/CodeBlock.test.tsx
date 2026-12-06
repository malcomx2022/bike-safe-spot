import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { CodeBlock } from './CodeBlock';

describe('CodeBlock (lot C)', () => {
  afterEach(() => vi.useRealTimers());

  it('annule le minuteur « Copié » au démontage', async () => {
    vi.useFakeTimers();
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
    const { unmount } = render(<CodeBlock value="4821" copyable />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button'));
    });
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
