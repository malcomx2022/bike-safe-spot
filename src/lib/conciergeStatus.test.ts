import { describe, it, expect } from 'vitest';
import type { ConciergeDTO } from '@/lib/apiTypes';
import { conciergeState, CONCIERGE_STATE_LABELS } from './conciergeStatus';

const c = (approval_status: string, is_active: boolean) =>
  ({ approval_status, is_active }) as ConciergeDTO;

describe('conciergeState', () => {
  it('calls a concierge online only when approved AND active — the public listing rule', () => {
    expect(conciergeState(c('approved', true))).toBe('online');
    expect(conciergeState(c('approved', false))).toBe('disabled');
  });

  it('never calls a concierge online while it awaits validation, even when active', () => {
    // C'est précisément ce que l'ancien badge « Active » laissait croire.
    expect(conciergeState(c('pending', true))).toBe('pending');
  });

  it('reports a rejection whatever the activation flag says', () => {
    expect(conciergeState(c('rejected', true))).toBe('rejected');
    expect(conciergeState(c('rejected', false))).toBe('rejected');
  });

  it('labels every state in French', () => {
    for (const label of Object.values(CONCIERGE_STATE_LABELS)) expect(label).toBeTruthy();
  });
});
