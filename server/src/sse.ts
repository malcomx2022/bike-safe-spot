import { env } from './env.js';

/**
 * Per-key counter of currently-open Server-Sent Events connections, used to cap how many
 * simultaneous streams one client (a user id, or an IP for anonymous streams) may hold. SSE
 * connections are long-lived; without a cap a single client can open thousands and exhaust
 * the server's sockets/memory (D — DoS). The count is in-process because each connection's
 * socket physically lives on one instance, so no shared store is needed.
 */
const counts = new Map<string, number>();

/**
 * Tries to reserve a stream slot for `key`. Returns false when the client already holds
 * `max` open connections (caller should reject with 429); otherwise reserves one and returns
 * true. Always pair a successful call with `releaseSseSlot` when the connection closes.
 */
export function acquireSseSlot(key: string, max: number = env.sseMaxConnectionsPerClient): boolean {
  const current = counts.get(key) ?? 0;
  if (current >= max) return false;
  counts.set(key, current + 1);
  return true;
}

/** Releases a previously-acquired slot for `key`. */
export function releaseSseSlot(key: string): void {
  const current = counts.get(key) ?? 0;
  if (current <= 1) counts.delete(key);
  else counts.set(key, current - 1);
}

/** Current number of open connections for `key` (test/introspection helper). */
export function sseConnectionCount(key: string): number {
  return counts.get(key) ?? 0;
}
