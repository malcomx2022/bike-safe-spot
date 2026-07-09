import { Router } from 'express';
import { prisma } from '../prisma.js';
import { ApiError, asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { env } from '../env.js';
import { serializeReservation } from '../serializers.js';

const router = Router();

/**
 * Mock payment endpoint (Stripe integration point). Confirms the reservation and
 * writes the commission ledger row using the active commission rate — logic that
 * previously lived, unsafely, in the client.
 */
router.post(
  '/:reservationId/pay',
  authenticate,
  asyncHandler(async (req, res) => {
    const reservation = await prisma.reservation.findUnique({
      where: { id: req.params.reservationId },
      include: { concierge: true, commission: true },
    });
    if (!reservation) throw new ApiError(404, 'Réservation introuvable');
    if (reservation.cyclistId !== req.user!.id && req.user!.role !== 'admin') {
      throw new ApiError(403, 'Accès refusé');
    }
    if (reservation.paymentStatus === 'paid') {
      throw new ApiError(400, 'Cette réservation est déjà payée');
    }

    const settings = await prisma.commissionSetting.findFirst({ where: { isActive: true } });
    const rate = settings ? Number(settings.commissionRate) : env.defaultCommissionRate;
    const total = Number(reservation.totalAmount);
    const commissionAmount = Math.round(total * rate * 100) / 100;
    const ownerPayout = Math.round((total - commissionAmount) * 100) / 100;

    const updated = await prisma.$transaction(async (tx) => {
      const r = await tx.reservation.update({
        where: { id: reservation.id },
        data: { paymentStatus: 'paid', status: 'confirmed' },
        include: { concierge: true, cyclist: { include: { profile: true } } },
      });
      if (!reservation.commission) {
        await tx.commission.create({
          data: {
            reservationId: reservation.id,
            ownerId: reservation.concierge.ownerId,
            commissionAmount,
            platformAmount: commissionAmount,
            ownerPayoutAmount: ownerPayout,
            commissionRate: rate,
            status: 'pending',
          },
        });
      }
      return r;
    });

    res.json(serializeReservation(updated));
  }),
);

export default router;
