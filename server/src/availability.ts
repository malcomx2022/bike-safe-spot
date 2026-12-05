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

/** Nombre maximal de sites par appel groupé (`GET /concierges/availability`). */
export const AVAILABILITY_BATCH_MAX = 100;

/**
 * Disponibilité de plusieurs sites sur un même créneau, en un nombre fixe de requêtes
 * (sites, réservations, blocages, pass en attente) au lieu de trois par site. Même règle
 * que `computeOccupancy` : réservations actives + pass retenus + places bloquées. Un
 * identifiant inconnu est absent du résultat.
 */
export async function getAvailabilities(
  conciergeIds: string[],
  start: Date,
  end: Date,
  client: Db = prisma,
): Promise<Record<string, Availability>> {
  const ids = [...new Set(conciergeIds)];
  if (ids.length === 0) return {};
  const [concierges, reserved, blocks, pending] = await Promise.all([
    client.conciergeService.findMany({
      // Un site fermé (compte de l'hôte effacé) n'a plus de disponibilité publique.
      where: { id: { in: ids }, deletedAt: null },
      select: { id: true, capacity: true, availableCapacity: true },
    }),
    client.reservation.groupBy({
      by: ['conciergeId'],
      where: { conciergeId: { in: ids }, status: { in: OCCUPYING_STATUSES }, ...overlapWhere(start, end) },
      _count: { _all: true },
    }),
    client.capacityBlock.groupBy({
      by: ['conciergeId'],
      where: { conciergeId: { in: ids }, ...overlapWhere(start, end) },
      _sum: { spots: true },
    }),
    client.pass.findMany({
      where: {
        conciergeId: { in: ids },
        status: 'pending',
        createdAt: { gt: new Date(Date.now() - PASS_HOLD_MS), lt: end },
      },
      select: { conciergeId: true, createdAt: true, plan: { select: { durationDays: true } } },
    }),
  ]);

  const reservedBy = new Map(reserved.map((r) => [r.conciergeId, r._count._all]));
  const blockedBy = new Map(blocks.map((b) => [b.conciergeId, b._sum.spots ?? 0]));
  const heldBy = new Map<string, number>();
  for (const p of pending) {
    if (!p.conciergeId) continue;
    if (p.createdAt.getTime() + p.plan.durationDays * 86_400_000 > start.getTime()) {
      heldBy.set(p.conciergeId, (heldBy.get(p.conciergeId) ?? 0) + 1);
    }
  }

  const out: Record<string, Availability> = {};
  for (const c of concierges) {
    const booked = (reservedBy.get(c.id) ?? 0) + (heldBy.get(c.id) ?? 0);
    const blocked = blockedBy.get(c.id) ?? 0;
    out[c.id] = {
      capacity: c.capacity,
      available_capacity: c.availableCapacity,
      booked,
      blocked,
      available: Math.max(0, c.availableCapacity - booked - blocked),
    };
  }
  return out;
}

/** Computes availability for a concierge over a time window. Returns null if unknown. */
export async function getAvailability(
  conciergeId: string,
  start: Date,
  end: Date,
  client: Db = prisma,
): Promise<Availability | null> {
  return (await getAvailabilities([conciergeId], start, end, client))[conciergeId] ?? null;
}
