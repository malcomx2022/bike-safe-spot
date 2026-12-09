import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { env, redisEnabled } from './env.js';
import { logger } from './logger.js';
import { failFastRedisOptions } from './redisOptions.js';

// In-process pub/sub for pushing real-time changes to SSE subscribers. Each open SSE
// connection listens on this local bus. For multi-instance deployments a Redis pub/sub
// layer (below) mirrors changes from other replicas onto this same bus, so a change on
// any node reaches SSE clients connected to every node. Two topics ride the bus:
// availability (per concierge) and concierge approvals.
export const bus = new EventEmitter();
bus.setMaxListeners(0);

/**
 * Lot E — flux SSE ouverts sur cette instance. Un flux ne se termine jamais de lui-même :
 * sans les fermer, `server.close` attendait 10 s puis l'arrêt était forcé (`exit(1)`) à chaque
 * redéploiement. `closeStreams` les termine ; le client se reconnecte (sur une autre instance).
 */
const openStreams = new Set<{ end: () => void }>();
/** Lot N : flux ouverts au nom d'un compte (flux des approbations), pour les couper avec lui. */
const userStreams = new Map<string, Set<{ end: () => void }>>();

/**
 * Enregistre un flux SSE ouvert ; renvoie la fonction qui le retire (à appeler à sa fermeture).
 * Avec `userId`, le flux est aussi coupé par `closeUserStreams` (suspension, changement de rôle,
 * de mot de passe, sessions révoquées).
 */
export function trackStream(stream: { end: () => void }, userId?: string): () => void {
  openStreams.add(stream);
  if (userId) {
    const set = userStreams.get(userId) ?? new Set();
    set.add(stream);
    userStreams.set(userId, set);
  }
  return () => {
    openStreams.delete(stream);
    if (userId) {
      const set = userStreams.get(userId);
      set?.delete(stream);
      if (set && set.size === 0) userStreams.delete(userId);
    }
  };
}

/**
 * Lot N : termine les flux ouverts au nom d'un compte. Lot R : avec Redis, l'ordre est aussi
 * publié aux autres instances, qui ferment les leurs aussitôt (avant, elles attendaient leur
 * vérification périodique, `SSE_ACCOUNT_CHECK_MS`, qui reste le filet si Redis est coupé).
 * Renvoie le nombre de flux fermés sur cette instance.
 */
export function closeUserStreams(userId: string): number {
  const closed = closeLocalUserStreams(userId);
  publishRemote({ topic: 'close_user', data: userId, origin: INSTANCE_ID });
  return closed;
}

function closeLocalUserStreams(userId: string): number {
  const set = userStreams.get(userId);
  if (!set) return 0;
  const streams = [...set];
  for (const stream of streams) {
    try {
      stream.end();
    } catch {
      // flux déjà fermé
    }
  }
  return streams.length;
}

/** Lot N : intervalle de revérification du compte derrière un flux SSE ouvert. */
export const SSE_ACCOUNT_CHECK_MS = 25_000;

/** Termine tous les flux SSE ouverts (arrêt du serveur). Renvoie leur nombre. */
export function closeStreams(): number {
  const count = openStreams.size;
  for (const stream of [...openStreams]) {
    try {
      stream.end();
    } catch {
      // flux déjà fermé
    }
  }
  openStreams.clear();
  return count;
}

const availChannel = (conciergeId: string) => `availability:${conciergeId}`;
const AVAIL_GLOBAL = 'availability:*';
const APPROVAL = 'approval:*';

/** Payload broadcast when a concierge's approval status changes (or it enters the queue). */
export interface ApprovalEvent {
  concierge_id: string;
  owner_id: string;
  approval_status: 'pending' | 'approved' | 'rejected';
}

// Identifies this process so the Redis subscriber can skip messages this instance
// published (it already emitted them locally) — exactly-once local delivery.
const INSTANCE_ID = randomUUID();

function localEmitAvailability(conciergeId: string): void {
  bus.emit(availChannel(conciergeId), conciergeId);
  bus.emit(AVAIL_GLOBAL, conciergeId);
}

function localEmitApproval(event: ApprovalEvent): void {
  bus.emit(APPROVAL, event);
}

// --- Redis pub/sub layer (opt-in via REDIS_URL) --------------------------------
// Lazily-created ioredis clients: one dedicated to SUBSCRIBE (can't run other
// commands while subscribed) and one for PUBLISH. Loaded only when REDIS_URL is set.
type RedisClient = import('ioredis').Redis;
let publisher: RedisClient | null = null;
let subscriber: RedisClient | null = null;

// Envelope carried over the shared Redis channel, discriminated by topic.
type Envelope =
  | { topic: 'availability'; data: string; origin: string }
  | { topic: 'approval'; data: ApprovalEvent; origin: string }
  | { topic: 'close_user'; data: string; origin: string };

/**
 * Remet à cette instance un message reçu sur le canal Redis partagé. Ses propres publications
 * sont ignorées (déjà remises localement) ; un message mal formé aussi. Exporté pour les tests.
 */
export function deliverRemoteMessage(payload: string): void {
  try {
    const msg = JSON.parse(payload) as Envelope;
    if (msg.origin === INSTANCE_ID) return;
    if (msg.topic === 'availability') localEmitAvailability(msg.data);
    else if (msg.topic === 'approval') localEmitApproval(msg.data);
    else if (msg.topic === 'close_user' && typeof msg.data === 'string') closeLocalUserStreams(msg.data);
  } catch {
    /* ignore malformed messages */
  }
}

/**
 * Connects the real-time bus to Redis when REDIS_URL is configured. Idempotent; a no-op
 * (in-process EventEmitter only) when Redis is disabled. Call once at startup.
 */
export async function initAvailabilityBus(): Promise<void> {
  if (!redisEnabled() || publisher) return;

  const { default: Redis } = await import('ioredis');
  publisher = new Redis(env.redisUrl, { lazyConnect: false, ...failFastRedisOptions() });
  // L'abonnement garde ses réessais (et pas de délai par commande) : il attend Redis et se
  // réabonne seul à la reconnexion.
  subscriber = publisher.duplicate({ maxRetriesPerRequest: null, commandTimeout: undefined });

  publisher.on('error', (err) => logger.error('redis.publisher_error', { error: err.message }));
  subscriber.on('error', (err) => logger.error('redis.subscriber_error', { error: err.message }));

  subscriber.on('message', (_ch, payload) => deliverRemoteMessage(payload));

  await subscriber.subscribe(env.redisAvailabilityChannel);
  logger.info('redis.availability_bus_connected', { channel: env.redisAvailabilityChannel });
}

/** Test de la page Intégrations (admin) : Redis répond-il ? Rejette si le bus n'est pas branché. */
export async function pingRedis(): Promise<void> {
  if (!publisher) throw new Error('Bus Redis non branché sur cette instance');
  await publisher.ping();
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

function publishRemote(envelope: Envelope): void {
  if (!publisher) return;
  publisher
    .publish(env.redisAvailabilityChannel, JSON.stringify(envelope))
    .catch((err) => logger.error('redis.publish_failed', { error: err?.message ?? String(err) }));
}

/**
 * Notifies SSE subscribers that a concierge's availability may have changed. Always
 * emits locally (immediate, independent of Redis health); when Redis is enabled it
 * also publishes so subscribers on other replicas are notified.
 */
export function emitAvailabilityChanged(conciergeId: string): void {
  localEmitAvailability(conciergeId);
  publishRemote({ topic: 'availability', data: conciergeId, origin: INSTANCE_ID });
}

/** Notifies SSE subscribers that a concierge's approval status changed (or it was created). */
export function emitApprovalChanged(event: ApprovalEvent): void {
  localEmitApproval(event);
  publishRemote({ topic: 'approval', data: event, origin: INSTANCE_ID });
}

export function onAvailabilityChanged(conciergeId: string, listener: () => void): () => void {
  const key = availChannel(conciergeId);
  bus.on(key, listener);
  return () => bus.off(key, listener);
}

/**
 * Subscribe to changes for ANY concierge, receiving the affected id. Lets a client
 * watch a whole list over a single SSE connection instead of one stream per concierge
 * (which would exhaust the browser's per-host connection limit).
 */
export function onAnyAvailabilityChanged(listener: (conciergeId: string) => void): () => void {
  bus.on(AVAIL_GLOBAL, listener);
  return () => bus.off(AVAIL_GLOBAL, listener);
}

/** Subscribe to concierge approval-status changes (admin queue / owner status, live). */
export function onApprovalChanged(listener: (event: ApprovalEvent) => void): () => void {
  bus.on(APPROVAL, listener);
  return () => bus.off(APPROVAL, listener);
}
