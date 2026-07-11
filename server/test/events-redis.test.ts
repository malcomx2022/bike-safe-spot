import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { env } from '../src/env.js';

// A minimal in-memory ioredis stand-in. Each `new Redis()` / `.duplicate()` registers
// an instance so the test can drive the subscriber's 'message' handler by hand.
const { instances } = vi.hoisted(() => ({ instances: [] as MockRedis[] }));

class MockRedis {
  handlers: Record<string, ((...args: unknown[]) => void)[]> = {};
  subscribed: string[] = [];
  published: Array<[string, string]> = [];
  constructor() {
    instances.push(this);
  }
  on(event: string, cb: (...args: unknown[]) => void) {
    (this.handlers[event] ||= []).push(cb);
    return this;
  }
  duplicate() {
    return new MockRedis();
  }
  async subscribe(ch: string) {
    this.subscribed.push(ch);
  }
  async publish(ch: string, payload: string) {
    this.published.push([ch, payload]);
    return 1;
  }
  async quit() {
    return 'OK';
  }
  // Test helper: fire a registered handler (e.g. an incoming 'message').
  fire(event: string, ...args: unknown[]) {
    (this.handlers[event] ?? []).forEach((cb) => cb(...args));
  }
}

vi.mock('ioredis', () => ({ default: MockRedis }));

const originalUrl = env.redisUrl;

beforeAll(() => {
  env.redisUrl = 'redis://mock:6379';
});

afterAll(async () => {
  const { closeAvailabilityBus } = await import('../src/events.js');
  await closeAvailabilityBus();
  env.redisUrl = originalUrl;
});

describe('availability bus over Redis (multi-instance)', () => {
  it('subscribes, publishes local changes, mirrors remote ones, and suppresses its own loopback', async () => {
    const { initAvailabilityBus, emitAvailabilityChanged, onAnyAvailabilityChanged } = await import(
      '../src/events.js'
    );

    await initAvailabilityBus();

    // new Redis() → publisher (instances[0]); publisher.duplicate() → subscriber (instances[1]).
    const [publisher, subscriber] = instances;
    expect(subscriber.subscribed).toContain(env.redisAvailabilityChannel);

    const seen: string[] = [];
    const off = onAnyAvailabilityChanged((id) => seen.push(id));

    // A local change emits locally AND publishes to Redis, tagged with this instance's origin.
    emitAvailabilityChanged('local-1');
    expect(seen).toEqual(['local-1']);
    expect(publisher.published).toHaveLength(1);
    const [ch, payload] = publisher.published[0];
    expect(ch).toBe(env.redisAvailabilityChannel);
    const env0 = JSON.parse(payload);
    const origin = env0.origin as string;
    expect(env0.topic).toBe('availability');
    expect(env0.data).toBe('local-1');

    // A message from ANOTHER instance is mirrored onto the local bus.
    subscriber.fire(
      'message',
      env.redisAvailabilityChannel,
      JSON.stringify({ topic: 'availability', data: 'remote-1', origin: 'other-node' }),
    );
    expect(seen).toEqual(['local-1', 'remote-1']);

    // Our own publication looping back through Redis is suppressed (no double delivery).
    subscriber.fire(
      'message',
      env.redisAvailabilityChannel,
      JSON.stringify({ topic: 'availability', data: 'local-1', origin }),
    );
    expect(seen).toEqual(['local-1', 'remote-1']);

    // Malformed payloads are ignored, not thrown.
    subscriber.fire('message', env.redisAvailabilityChannel, 'not-json');
    expect(seen).toEqual(['local-1', 'remote-1']);

    off();
  });

  it('carries approval events over the same channel, filtered by topic and origin', async () => {
    const { initAvailabilityBus, emitApprovalChanged, onApprovalChanged } = await import('../src/events.js');
    await initAvailabilityBus();
    const [publisher, subscriber] = instances;

    const seen: string[] = [];
    const off = onApprovalChanged((e) => seen.push(`${e.concierge_id}:${e.approval_status}`));

    // Local approval change: emitted locally + published with topic 'approval'.
    publisher.published.length = 0;
    emitApprovalChanged({ concierge_id: 'c1', owner_id: 'o1', approval_status: 'approved' });
    expect(seen).toEqual(['c1:approved']);
    const envlp = JSON.parse(publisher.published.at(-1)![1]);
    expect(envlp.topic).toBe('approval');
    expect(envlp.data.concierge_id).toBe('c1');
    const origin = envlp.origin as string;

    // Remote approval mirrored; own loopback suppressed; availability topic ignored here.
    subscriber.fire(
      'message',
      env.redisAvailabilityChannel,
      JSON.stringify({ topic: 'approval', data: { concierge_id: 'c2', owner_id: 'o2', approval_status: 'rejected' }, origin: 'other' }),
    );
    subscriber.fire(
      'message',
      env.redisAvailabilityChannel,
      JSON.stringify({ topic: 'approval', data: { concierge_id: 'c1', owner_id: 'o1', approval_status: 'approved' }, origin }),
    );
    subscriber.fire('message', env.redisAvailabilityChannel, JSON.stringify({ topic: 'availability', data: 'x', origin: 'other' }));
    expect(seen).toEqual(['c1:approved', 'c2:rejected']);

    off();
  });
});
