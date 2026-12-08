import { describe, it, expect, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { api } from './helpers.js';
import { acquireSseSlot, releaseSseSlot, sseConnectionCount } from '../src/sse.js';
import { env } from '../src/env.js';

describe('D3 — SSE connection cap (per client)', () => {
  it('allows up to max slots then refuses, freeing one on release', () => {
    const key = `test:${randomUUID()}`;
    // Fill up to the cap of 3.
    expect(acquireSseSlot(key, 3)).toBe(true);
    expect(acquireSseSlot(key, 3)).toBe(true);
    expect(acquireSseSlot(key, 3)).toBe(true);
    expect(sseConnectionCount(key)).toBe(3);
    // Over the cap: refused.
    expect(acquireSseSlot(key, 3)).toBe(false);
    // Free one, a new connection fits again.
    releaseSseSlot(key);
    expect(sseConnectionCount(key)).toBe(2);
    expect(acquireSseSlot(key, 3)).toBe(true);
    // Cleanup.
    releaseSseSlot(key);
    releaseSseSlot(key);
    releaseSseSlot(key);
    expect(sseConnectionCount(key)).toBe(0);
  });

  it('never underflows below zero', () => {
    const key = `test:${randomUUID()}`;
    releaseSseSlot(key);
    releaseSseSlot(key);
    expect(sseConnectionCount(key)).toBe(0);
  });

  it('keys are independent', () => {
    const a = `test:${randomUUID()}`;
    const b = `test:${randomUUID()}`;
    expect(acquireSseSlot(a, 1)).toBe(true);
    expect(acquireSseSlot(a, 1)).toBe(false); // a is full
    expect(acquireSseSlot(b, 1)).toBe(true); // b independent
    releaseSseSlot(a);
    releaseSseSlot(b);
  });

  // Lot V : les flux publics des disponibilités ont leur propre plafond, par IP.
  describe('the availability stream rejects once the per-IP cap is reached (429)', () => {
    const original = env.sseMaxConnectionsPerIp;
    afterEach(() => {
      env.sseMaxConnectionsPerIp = original;
    });

    it('returns 429 when no slot is available', async () => {
      env.sseMaxConnectionsPerIp = 0; // every new connection is over the cap
      const res = await api().get('/api/concierges/availability/stream');
      expect(res.status).toBe(429);
      expect(res.body.error).toMatch(/connexions simultanées/i);
    });
  });
});
