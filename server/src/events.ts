import { EventEmitter } from 'node:events';

// In-process pub/sub for pushing availability changes to SSE subscribers.
// Single-instance only; for multi-instance deployments back this with Redis pub/sub.
export const bus = new EventEmitter();
bus.setMaxListeners(0);

const channel = (conciergeId: string) => `availability:${conciergeId}`;

/** Notifies SSE subscribers that a concierge's availability may have changed. */
export function emitAvailabilityChanged(conciergeId: string): void {
  bus.emit(channel(conciergeId));
}

export function onAvailabilityChanged(conciergeId: string, listener: () => void): () => void {
  const key = channel(conciergeId);
  bus.on(key, listener);
  return () => bus.off(key, listener);
}
