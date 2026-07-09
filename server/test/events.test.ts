import { describe, it, expect } from 'vitest';
import { emitAvailabilityChanged, onAvailabilityChanged, onAnyAvailabilityChanged } from '../src/events.js';

describe('availability event bus', () => {
  it('notifies a per-concierge listener only for its own id', () => {
    const hits: string[] = [];
    const off = onAvailabilityChanged('c1', () => hits.push('c1'));
    emitAvailabilityChanged('c1');
    emitAvailabilityChanged('c2');
    off();
    emitAvailabilityChanged('c1'); // ignored after unsubscribe
    expect(hits).toEqual(['c1']);
  });

  it('notifies a global listener with the affected id for any concierge', () => {
    const seen: string[] = [];
    const off = onAnyAvailabilityChanged((id) => seen.push(id));
    emitAvailabilityChanged('a');
    emitAvailabilityChanged('b');
    off();
    emitAvailabilityChanged('c'); // ignored after unsubscribe
    expect(seen).toEqual(['a', 'b']);
  });
});
