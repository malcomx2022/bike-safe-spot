import { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';

// A reservation occupies a slot while it is pending, confirmed or in progress.
// Cancelled and completed reservations free the slot.
const OCCUPYING_STATUSES = ['pending', 'confirmed', 'in_progress'];

type Db = Prisma.TransactionClient;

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
      startDate: { lt: end },
      endDate: { gt: start },
      ...(excludeReservationId ? { id: { not: excludeReservationId } } : {}),
    },
  });
}

export interface Availability {
  capacity: number; // physical max
  available_capacity: number; // owner-managed open spots (pool size)
  booked: number; // active reservations overlapping the window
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
  const booked = await countOverlapping(conciergeId, start, end, client);
  return {
    capacity: concierge.capacity,
    available_capacity: concierge.availableCapacity,
    booked,
    available: Math.max(0, concierge.availableCapacity - booked),
  };
}
