import { randomBytes } from 'node:crypto';
import Redis from 'ioredis';
import { failFastRedisOptions } from '../redisOptions.js';
import { env, redisEnabled } from '../env.js';
import { logger } from '../logger.js';

/**
 * Single-use, short-lived tickets that let an EventSource authenticate a Server-Sent Events
 * stream WITHOUT putting a real access token in the query string (which leaks into server
 * logs, proxy logs, browser history and Referer headers — I / information disclosure). The
 * client, already authenticated via the Authorization header, exchanges its token for an
 * opaque ticket, then opens the stream with `?ticket=…`. A ticket is bound to the viewer,
 * expires within seconds and is consumed on first use, so even a leaked one is near-worthless.
 *
 * Backed by Redis when REDIS_URL is set (so the ticket issued on one replica validates on the
 * replica that receives the stream connection); otherwise an in-process Map (single instance).
 */
export interface StreamViewer {
  id: string;
  role: string;
}

const PREFIX = 'sse:ticket:';

// In-process fallback store (used when Redis is disabled): ticket -> viewer + expiry.
const memory = new Map<string, { viewer: StreamViewer; expiresAt: number }>();

let redis: Redis | null = null;
function getRedis(): Redis {
  if (!redis) {
    redis = new Redis(env.redisUrl, failFastRedisOptions());
    redis.on('error', (err) => logger.error('redis.stream_ticket_error', { error: err.message }));
  }
  return redis;
}

/** Removes expired entries from the in-memory store (cheap opportunistic sweep). */
function sweepMemory(now: number): void {
  for (const [ticket, entry] of memory) {
    if (entry.expiresAt <= now) memory.delete(ticket);
  }
}

/** Issues a single-use ticket for the viewer and returns the opaque token. */
export async function issueStreamTicket(viewer: StreamViewer): Promise<string> {
  const ticket = randomBytes(32).toString('hex');
  if (redisEnabled()) {
    await getRedis().set(PREFIX + ticket, JSON.stringify(viewer), 'PX', env.streamTicketTtlMs);
  } else {
    const now = Date.now();
    sweepMemory(now);
    memory.set(ticket, { viewer, expiresAt: now + env.streamTicketTtlMs });
  }
  return ticket;
}

/**
 * Atomically validates and consumes a ticket. Returns the bound viewer on success, or null
 * when the ticket is missing, already used or expired. Single-use: a second call always fails.
 */
export async function consumeStreamTicket(ticket: string): Promise<StreamViewer | null> {
  if (!ticket) return null;
  if (redisEnabled()) {
    // GETDEL reads and deletes in one atomic step, enforcing single use.
    const raw = (await getRedis().call('GETDEL', PREFIX + ticket)) as string | null;
    if (!raw) return null;
    try {
      return JSON.parse(raw) as StreamViewer;
    } catch {
      return null;
    }
  }
  const entry = memory.get(ticket);
  if (!entry) return null;
  memory.delete(ticket); // consume regardless of expiry
  if (entry.expiresAt <= Date.now()) return null;
  return entry.viewer;
}

/** Closes the Redis client (graceful shutdown). No-op when Redis is disabled. */
export async function closeStreamTicketStore(): Promise<void> {
  if (redis) {
    await redis.quit().catch(() => undefined);
    redis = null;
  }
}
