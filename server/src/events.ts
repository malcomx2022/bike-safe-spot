import { EventEmitter } from 'node:events';

// In-process pub/sub for pushing availability changes to SSE subscribers.
// Single-instance only; for multi-instance deployments back this with Redis pub/sub.
export const bus = new EventEmitter();
bus.setMaxListeners(0);

const channel = (conciergeId: string) => `availability:${conciergeId}`;
const GLOBAL = 'availability:*';

/** Notifies SSE subscribers that a concierge's availability may have changed. */
export function emitAvailabilityChanged(conciergeId: string): void {
  bus.emit(channel(conciergeId));
  bus.emit(GLOBAL, conciergeId);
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
