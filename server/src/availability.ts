import { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';

// A reservation occupies a slot while it is pending, confirmed or in progress.
// Cancelled and completed reservations free the slot.
const OCCUPYING_STATUSES = ['pending', 'confirmed', 'in_progress'];

type Db = Prisma.TransactionClient;

const overlapWhere = (start: Date, end: Date) => ({
  startDate: { lt: end },
  endDate: { gt: start },
});

/**
 * Counts active reservations for a concierge whose time window overlaps [start, end).
 * Two intervals overlap iff start < otherEnd AND end > otherStart.
 */
export function countOverlapping(
  conciergeId: string,
  start: Date,
  end: Date,
  client: Db = prisma,
  excludeReservationId?: string,
): Promise<number> {
  return client.reservation.count({
    where: {
      conciergeId,
      status: { in: OCCUPYING_STATUSES },
      ...overlapWhere(start, end),
      ...(excludeReservationId ? { id: { not: excludeReservationId } } : {}),
    },
  });
}

/** Sum of spots reserved by owner capacity blocks overlapping [start, end). */
export async function sumBlockedSpots(
  conciergeId: string,
  start: Date,
  end: Date,
  client: Db = prisma,
): Promise<number> {
  const res = await client.capacityBlock.aggregate({
    where: { conciergeId, ...overlapWhere(start, end) },
    _sum: { spots: true },
  });
  return res._sum.spots ?? 0;
}

/**
 * Durée pendant laquelle un pass souscrit mais pas encore payé retient une place. Stripe
 * confirme d'ordinaire en quelques secondes ; passé ce délai, une demande abandonnée ne
 * bloque plus le site.
 */
export const PASS_HOLD_MS = 30 * 60_000;

/**
 * Places retenues par des pass en attente de paiement (lot B3) : leur première
 * réservation-période n'existe qu'au webhook `invoice.paid`, donc `countOverlapping` ne les
 * voit pas encore. Un pass commence à sa souscription et dure une période de sa formule.
 */
export async function countPassHolds(
  conciergeId: string,
  start: Date,
  end: Date,
  client: Db = prisma,
): Promise<number> {
  const pending = await client.pass.findMany({
    where: { conciergeId, status: 'pending', createdAt: { gt: new Date(Date.now() - PASS_HOLD_MS), lt: end } },
    select: { createdAt: true, plan: { select: { durationDays: true } } },
  });
  return pending.filter((p) => p.createdAt.getTime() + p.plan.durationDays * 86_400_000 > start.getTime()).length;
}

/** Total occupancy (active reservations + pass holds + blocked spots) over [start, end). */
export async function computeOccupancy(
  conciergeId: string,
  start: Date,
  end: Date,
  client: Db = prisma,
): Promise<number> {
  const [booked, held, blocked] = await Promise.all([
    countOverlapping(conciergeId, start, end, client),
    countPassHolds(conciergeId, start, end, client),
    sumBlockedSpots(conciergeId, start, end, client),
  ]);
  return booked + held + blocked;
}

export interface Availability {
  capacity: number; // physical max
  available_capacity: number; // owner-managed open spots (pool size)
  booked: number; // active reservations (and pass holds) overlapping the window
  blocked: number; // spots reserved by owner blocks overlapping the window
  available: number; // spots free for the window
}

/** Computes availability for a concierge over a time window. Returns null if unknown. */
export async function getAvailability(
  conciergeId: string,
  start: Date,
  end: Date,
  client: Db = prisma,
): Promise<Availability | null> {
  const concierge = await client.conciergeService.findUnique({ where: { id: conciergeId } });
  if (!concierge) return null;
  const [reserved, held, blocked] = await Promise.all([
    countOverlapping(conciergeId, start, end, client),
    countPassHolds(conciergeId, start, end, client),
    sumBlockedSpots(conciergeId, start, end, client),
  ]);
  const booked = reserved + held;
  return {
    capacity: concierge.capacity,
    available_capacity: concierge.availableCapacity,
    booked,
    blocked,
    available: Math.max(0, concierge.availableCapacity - booked - blocked),
  };
}
