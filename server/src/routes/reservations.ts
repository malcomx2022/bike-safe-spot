import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../prisma.js';
import { ApiError, asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { validateBody } from '../middleware/validate.js';
import { serializeReservation } from '../serializers.js';
import { computeOccupancy } from '../availability.js';
import { emitAvailabilityChanged } from '../events.js';

const router = Router();

const createSchema = z.object({
  concierge_id: z.string().uuid(),
  start_date: z.string().datetime(),
  end_date: z.string().datetime(),
  special_requests: z.string().max(1000).optional().nullable(),
});

/**
 * Server-side price computation. The old client sent `total_amount` directly,
 * which let a user book at any price. We now derive it from the concierge's
 * rates and the booked duration.
 */
function computeTotal(start: Date, end: Date, hourlyRate: number, dailyRate: number): number {
  const ms = end.getTime() - start.getTime();
  const hours = Math.max(1, Math.ceil(ms / (1000 * 60 * 60)));
  const amount = hours >= 24 ? Math.ceil(hours / 24) * dailyRate : hours * hourlyRate;
  return Math.round(amount * 100) / 100;
}

const reservationInclude = {
  concierge: true,
  cyclist: { include: { profile: true } },
} satisfies Prisma.ReservationInclude;

// GET /api/reservations?scope=mine|owner|admin
router.get(
  '/',
  authenticate,
  asyncHandler(async (req, res) => {
    const scope = typeof req.query.scope === 'string' ? req.query.scope : 'mine';
    const status = typeof req.query.status === 'string' ? req.query.status.split(',') : undefined;

    let where: Prisma.ReservationWhereInput;
    if (scope === 'admin') {
      if (req.user!.role !== 'admin') throw new ApiError(403, 'Accès refusé');
      where = {};
    } else if (scope === 'owner') {
      if (req.user!.role !== 'owner' && req.user!.role !== 'admin') {
        throw new ApiError(403, 'Accès refusé');
      }
      where = { concierge: { ownerId: req.user!.id } };
    } else {
      where = { cyclistId: req.user!.id };
    }
    if (status) where = { ...where, status: { in: status } };

    const reservations = await prisma.reservation.findMany({
      where,
      include: reservationInclude,
      orderBy: { createdAt: 'desc' },
    });
    res.json(reservations.map(serializeReservation));
  }),
);

// GET /api/reservations/:id
router.get(
  '/:id',
  authenticate,
  asyncHandler(async (req, res) => {
    const reservation = await prisma.reservation.findUnique({
      where: { id: req.params.id },
      include: reservationInclude,
    });
    if (!reservation) throw new ApiError(404, 'Réservation introuvable');
    const isOwner = reservation.concierge.ownerId === req.user!.id;
    if (reservation.cyclistId !== req.user!.id && !isOwner && req.user!.role !== 'admin') {
      throw new ApiError(403, 'Accès refusé');
    }
    res.json(serializeReservation(reservation));
  }),
);

// POST /api/reservations — cyclist creates a reservation (price computed server-side)
router.post(
  '/',
  authenticate,
  validateBody(createSchema),
  asyncHandler(async (req, res) => {
    if (req.user!.role !== 'cyclist' && req.user!.role !== 'admin') {
      throw new ApiError(403, 'Seuls les cyclistes peuvent réserver');
    }
    const body = req.body as z.infer<typeof createSchema>;
    const start = new Date(body.start_date);
    const end = new Date(body.end_date);
    if (end <= start) throw new ApiError(400, 'La date de fin doit être après la date de début');

    const concierge = await prisma.conciergeService.findUnique({ where: { id: body.concierge_id } });
    if (!concierge || !concierge.isActive || concierge.approvalStatus !== 'approved') {
      throw new ApiError(404, 'Conciergerie indisponible');
    }

    const total = computeTotal(start, end, Number(concierge.hourlyRate), Number(concierge.dailyRate));
    const pinCode = String(Math.floor(1000 + Math.random() * 9000));

    // Anti-overbooking: count + create run in a serializable transaction so two
    // concurrent bookings for the last spot cannot both succeed.
    const reservation = await prisma.$transaction(
      async (tx) => {
        const occupied = await computeOccupancy(concierge.id, start, end, tx);
        if (occupied >= concierge.availableCapacity) {
          throw new ApiError(409, 'Plus de place disponible sur ce créneau');
        }
        const created = await tx.reservation.create({
          data: {
            cyclistId: req.user!.id,
            conciergeId: concierge.id,
            startDate: start,
            endDate: end,
            totalAmount: total,
            specialRequests: body.special_requests ?? null,
            status: 'pending',
            paymentStatus: 'pending',
          },
        });
        await tx.validationCode.create({
          data: {
            reservationId: created.id,
            qrCode: `BIKE-${created.id}-${pinCode}-${Date.now()}`,
            pinCode,
          },
        });
        return tx.reservation.findUnique({ where: { id: created.id }, include: reservationInclude });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );

    emitAvailabilityChanged(concierge.id);
    res.status(201).json(serializeReservation(reservation));
  }),
);

// POST /api/reservations/:id/cancel — cyclist cancels their own pending reservation
router.post(
  '/:id/cancel',
  authenticate,
  asyncHandler(async (req, res) => {
    const reservation = await prisma.reservation.findUnique({ where: { id: req.params.id } });
    if (!reservation) throw new ApiError(404, 'Réservation introuvable');

    const isCyclist = reservation.cyclistId === req.user!.id;
    const isAdmin = req.user!.role === 'admin';
    if (!isCyclist && !isAdmin) throw new ApiError(403, 'Accès refusé');
    if (isCyclist && !isAdmin && reservation.status !== 'pending') {
      throw new ApiError(400, 'Seules les réservations en attente peuvent être annulées');
    }

    const updated = await prisma.reservation.update({
      where: { id: reservation.id },
      data: { status: 'cancelled' },
      include: reservationInclude,
    });
    emitAvailabilityChanged(updated.conciergeId);
    res.json(serializeReservation(updated));
  }),
);

export default router;
