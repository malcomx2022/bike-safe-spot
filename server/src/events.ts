import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { env, redisEnabled } from './env.js';
import { logger } from './logger.js';

// In-process pub/sub for pushing availability changes to SSE subscribers. Each open
// SSE connection listens on this local bus. For multi-instance deployments a Redis
// pub/sub layer (below) mirrors changes from other replicas onto this same bus, so a
// change on any node reaches SSE clients connected to every node.
export const bus = new EventEmitter();
bus.setMaxListeners(0);

const channel = (conciergeId: string) => `availability:${conciergeId}`;
const GLOBAL = 'availability:*';

// Identifies this process so the Redis subscriber can skip messages this instance
// published (it already emitted them locally) — exactly-once local delivery.
const INSTANCE_ID = randomUUID();

/** Emits an availability change on the local bus only (in-process subscribers). */
function localEmit(conciergeId: string): void {
  bus.emit(channel(conciergeId), conciergeId);
  bus.emit(GLOBAL, conciergeId);
}

// --- Redis pub/sub layer (opt-in via REDIS_URL) --------------------------------
// Lazily-created ioredis clients: one dedicated to SUBSCRIBE (can't run other
// commands while subscribed) and one for PUBLISH. Loaded only when REDIS_URL is set.
type RedisClient = import('ioredis').Redis;
let publisher: RedisClient | null = null;
let subscriber: RedisClient | null = null;

interface AvailabilityMessage {
  id: string;
  origin: string;
}

/**
 * Connects the availability bus to Redis when REDIS_URL is configured. Idempotent;
 * a no-op (in-process EventEmitter only) when Redis is disabled. Call once at startup.
 */
export async function initAvailabilityBus(): Promise<void> {
  if (!redisEnabled() || publisher) return;

  const { default: Redis } = await import('ioredis');
  publisher = new Redis(env.redisUrl, { lazyConnect: false, maxRetriesPerRequest: null });
  subscriber = publisher.duplicate();

  publisher.on('error', (err) => logger.error('redis.publisher_error', { error: err.message }));
  subscriber.on('error', (err) => logger.error('redis.subscriber_error', { error: err.message }));

  subscriber.on('message', (_ch, payload) => {
    try {
      const msg = JSON.parse(payload) as AvailabilityMessage;
      // Skip our own publications — they were already delivered via localEmit.
      if (msg.origin === INSTANCE_ID) return;
      localEmit(msg.id);
    } catch {
      /* ignore malformed messages */
    }
  });

  await subscriber.subscribe(env.redisAvailabilityChannel);
  logger.info('redis.availability_bus_connected', { channel: env.redisAvailabilityChannel });
}

/** Closes the Redis clients (graceful shutdown). No-op when Redis is disabled. */
export async function closeAvailabilityBus(): Promise<void> {
  await Promise.all([
    subscriber?.quit().catch(() => undefined),
    publisher?.quit().catch(() => undefined),
  ]);
  subscriber = null;
  publisher = null;
}

/**
 * Notifies SSE subscribers that a concierge's availability may have changed. Always
 * emits locally (immediate, independent of Redis health); when Redis is enabled it
 * also publishes so subscribers on other replicas are notified.
 */
export function emitAvailabilityChanged(conciergeId: string): void {
  localEmit(conciergeId);
  if (publisher) {
    const message: AvailabilityMessage = { id: conciergeId, origin: INSTANCE_ID };
    publisher
      .publish(env.redisAvailabilityChannel, JSON.stringify(message))
      .catch((err) => logger.error('redis.publish_failed', { error: err?.message ?? String(err) }));
  }
}

export function onAvailabilityChanged(conciergeId: string, listener: () => void): () => void {
  const key = channel(conciergeId);
  bus.on(key, listener);
  return () => bus.off(key, listener);
}

/**
 * Subscribe to changes for ANY concierge, receiving the affected id. Lets a client
 * watch a whole list over a single SSE connection instead of one stream per concierge
 * (which would exhaust the browser's per-host connection limit).
 */
export function onAnyAvailabilityChanged(listener: (conciergeId: string) => void): () => void {
  bus.on(GLOBAL, listener);
  return () => bus.off(GLOBAL, listener);
}
