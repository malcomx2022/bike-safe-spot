import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma.js';
import { ApiError, asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/authorize.js';
import { validateBody } from '../middleware/validate.js';
import { serializeDispute } from '../serializers.js';
import { emitAvailabilityChanged } from '../events.js';
import { getStripe } from '../stripe.js';
import { env } from '../env.js';
import { sendEmail } from '../email.js';
import { recordLedger } from '../ledger.js';
import { recordAudit } from '../audit.js';

const router = Router();

const disputeInclude = {
  reservation: { include: { concierge: true } },
  cyclist: { include: { profile: true } },
} as const;

const round2 = (n: number) => Math.round(n * 100) / 100;

// POST /api/disputes — a cyclist contests one of their paid reservations
router.post(
  '/',
  authenticate,
  validateBody(
    z.object({
      reservation_id: z.string().uuid(),
      reason: z.string().min(5).max(2000),
    }),
  ),
  asyncHandler(async (req, res) => {
    const reservation = await prisma.reservation.findUnique({
      where: { id: req.body.reservation_id },
      include: { disputes: true },
    });
    if (!reservation) throw new ApiError(404, 'Réservation introuvable');
    if (reservation.cyclistId !== req.user!.id) throw new ApiError(403, 'Accès refusé');
    if (!['paid', 'partially_refunded'].includes(reservation.paymentStatus)) {
      throw new ApiError(400, 'Seule une réservation payée peut faire l’objet d’un litige');
    }
    if (reservation.disputes.some((d) => d.status === 'open')) {
      throw new ApiError(409, 'Un litige est déjà ouvert pour cette réservation');
    }

    const dispute = await prisma.dispute.create({
      data: {
        reservationId: reservation.id,
        cyclistId: req.user!.id,
        reason: req.body.reason,
        status: 'open',
      },
      include: disputeInclude,
    });
    res.status(201).json(serializeDispute(dispute));
  }),
);

// GET /api/disputes?scope=mine|owner|admin&status=
//   mine  — the cyclist's own disputes
//   owner — disputes filed against the signed-in owner's concierges (read-only)
//   admin — everything
router.get(
  '/',
  authenticate,
  asyncHandler(async (req, res) => {
    const scope = typeof req.query.scope === 'string' ? req.query.scope : 'mine';
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    let where: Record<string, unknown> = {};
    if (scope === 'admin') {
      if (req.user!.role !== 'admin') throw new ApiError(403, 'Accès refusé');
      if (status) where.status = status;
    } else if (scope === 'owner') {
      if (req.user!.role !== 'owner' && req.user!.role !== 'admin') {
        throw new ApiError(403, 'Accès refusé');
      }
      where = {
        reservation: { concierge: { ownerId: req.user!.id } },
        ...(status ? { status } : {}),
      };
    } else {
      where = { cyclistId: req.user!.id, ...(status ? { status } : {}) };
    }
    const disputes = await prisma.dispute.findMany({
      where,
      include: disputeInclude,
      orderBy: { createdAt: 'desc' },
    });
    const serialized = disputes.map(serializeDispute);
    if (scope === 'owner' && req.user!.role !== 'admin') {
      // Un propriétaire consulte le litige, pas l'identité du plaignant : ses
      // coordonnées ne sont pas nécessaires ici (elles restent accessibles via
      // la réservation concernée).
      for (const d of serialized) delete d.cyclist_profile;
    }
    res.json(serialized);
  }),
);

// GET /api/disputes/:id — cyclist(own)/admin
router.get(
  '/:id',
  authenticate,
  asyncHandler(async (req, res) => {
    const dispute = await prisma.dispute.findUnique({ where: { id: req.params.id }, include: disputeInclude });
    if (!dispute) throw new ApiError(404, 'Litige introuvable');
    if (dispute.cyclistId !== req.user!.id && req.user!.role !== 'admin') {
      throw new ApiError(403, 'Accès refusé');
    }
    res.json(serializeDispute(dispute));
  }),
);

// POST /api/disputes/:id/resolve — admin resolves in the cyclist's favour with a
// (partial or full) refund. The refund is taken from the owner's payout first, then
// from the platform commission, keeping the commission ledger consistent.
router.post(
  '/:id/resolve',
  authenticate,
  requireRole('admin'),
  validateBody(
    z.object({
      refund_amount: z.number().positive(),
      resolution: z.string().max(2000).optional(),
    }),
  ),
  asyncHandler(async (req, res) => {
    const dispute = await prisma.dispute.findUnique({
      where: { id: req.params.id },
      include: { reservation: { include: { commission: true, cyclist: { include: { profile: true } } } } },
    });
    if (!dispute) throw new ApiError(404, 'Litige introuvable');
    if (dispute.status !== 'open') throw new ApiError(400, 'Ce litige est déjà tranché');

    const reservation = dispute.reservation;
    if (reservation.paymentStatus !== 'paid') {
      throw new ApiError(400, 'La réservation n’est pas dans un état remboursable');
    }
    const commission = reservation.commission;
    if (commission && commission.status === 'paid') {
      throw new ApiError(400, 'La commission a déjà été reversée au propriétaire ; remboursement à traiter manuellement');
    }

    const total = Number(reservation.totalAmount);
    const refund = round2(req.body.refund_amount);
    if (refund > total) {
      throw new ApiError(400, `Le remboursement ne peut pas dépasser le montant payé (${total} €)`);
    }
    const isFull = refund >= total;

    // Issue the Stripe refund first; only mutate state if it succeeds.
    const stripe = getStripe();
    if (stripe && reservation.paymentIntentId) {
      try {
        await stripe.refunds.create({
          payment_intent: reservation.paymentIntentId,
          amount: Math.round(refund * 100),
        });
      } catch {
        throw new ApiError(502, 'Le remboursement Stripe a échoué');
      }
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (isFull) {
        await tx.reservation.update({
          where: { id: reservation.id },
          data: { paymentStatus: 'refunded', status: 'cancelled' },
        });
        if (commission && commission.status !== 'refunded') {
          await tx.commission.update({ where: { id: commission.id }, data: { status: 'refunded' } });
        }
      } else {
        await tx.reservation.update({
          where: { id: reservation.id },
          data: { paymentStatus: 'partially_refunded' },
        });
        if (commission) {
          // Refund comes out of the owner's payout first, then the platform commission.
          const ownerPayout = Number(commission.ownerPayoutAmount);
          const platform = Number(commission.platformAmount);
          const newOwnerPayout = round2(Math.max(0, ownerPayout - refund));
          const excess = round2(Math.max(0, refund - ownerPayout));
          const newPlatform = round2(Math.max(0, platform - excess));
          await tx.commission.update({
            where: { id: commission.id },
            data: {
              ownerPayoutAmount: newOwnerPayout,
              platformAmount: newPlatform,
              commissionAmount: newPlatform,
            },
          });
        }
      }

      // Ledger: money back out + reversal of the same split the commission adjustment used.
      // (Resolve is blocked when the commission is already paid out, so the owner's share
      // is always reversed from `owner_payable`.)
      const ledgerMovements: { account: 'refund' | 'platform_commission' | 'owner_payable'; amount: number }[] = [
        { account: 'refund', amount: refund },
      ];
      if (commission) {
        const ownerPayout = Number(commission.ownerPayoutAmount);
        const platform = Number(commission.platformAmount);
        const ownerCut = isFull ? ownerPayout : round2(Math.min(refund, ownerPayout));
        const platformCut = isFull ? platform : round2(Math.max(0, refund - ownerPayout));
        ledgerMovements.push({ account: 'owner_payable', amount: -ownerCut });
        ledgerMovements.push({ account: 'platform_commission', amount: -platformCut });
      }
      await recordLedger(
        tx,
        {
          entryType: 'refund',
          occurredAt: new Date(),
          reference: `RES-${reservation.id.slice(0, 8)}`,
          description: isFull ? 'Remboursement de litige (total)' : 'Remboursement de litige (partiel)',
          ownerId: commission?.ownerId ?? null,
          reservationId: reservation.id,
        },
        ledgerMovements,
      );

      return tx.dispute.update({
        where: { id: dispute.id },
        data: {
          status: 'resolved',
          refundAmount: refund,
          resolution: req.body.resolution ?? null,
          resolvedById: req.user!.id,
          resolvedAt: new Date(),
        },
        include: disputeInclude,
      });
    });

    if (isFull) emitAvailabilityChanged(reservation.conciergeId);

    // Best-effort notification.
    const email = reservation.cyclist?.profile?.email;
    if (email) {
      const amount = new Intl.NumberFormat('fr-FR', {
        style: 'currency',
        currency: env.stripeCurrency.toUpperCase(),
      }).format(refund);
      await sendEmail({
        to: email,
        subject: 'Résolution de votre litige BikeConciergerie',
        html: `<div style="font-family:Arial,sans-serif"><h2 style="color:#16a34a">BikeConciergerie</h2>
          <p>Votre litige a été résolu en votre faveur. Un remboursement de <strong>${amount}</strong> a été émis.</p>
          <p style="color:#6b7280;font-size:12px">Le remboursement peut prendre quelques jours à apparaître selon votre banque.</p></div>`,
      });
    }

    await recordAudit({
      actorId: req.user!.id,
      action: 'dispute.resolve',
      targetType: 'dispute',
      targetId: dispute.id,
      metadata: {
        reservation_id: reservation.id,
        refund_amount: refund,
        kind: isFull ? 'full' : 'partial',
        resolution: req.body.resolution ?? null,
      },
      ip: req.ip,
    });
    res.json(serializeDispute(updated));
  }),
);

// POST /api/disputes/:id/reject — admin closes a dispute with no refund
router.post(
  '/:id/reject',
  authenticate,
  requireRole('admin'),
  validateBody(z.object({ resolution: z.string().max(2000).optional() })),
  asyncHandler(async (req, res) => {
    const dispute = await prisma.dispute.findUnique({ where: { id: req.params.id } });
    if (!dispute) throw new ApiError(404, 'Litige introuvable');
    if (dispute.status !== 'open') throw new ApiError(400, 'Ce litige est déjà tranché');

    const updated = await prisma.dispute.update({
      where: { id: dispute.id },
      data: {
        status: 'rejected',
        resolution: req.body.resolution ?? null,
        resolvedById: req.user!.id,
        resolvedAt: new Date(),
      },
      include: disputeInclude,
    });
    await recordAudit({
      actorId: req.user!.id,
      action: 'dispute.reject',
      targetType: 'dispute',
      targetId: dispute.id,
      metadata: { reservation_id: dispute.reservationId, resolution: req.body.resolution ?? null },
      ip: req.ip,
    });
    res.json(serializeDispute(updated));
  }),
);

export default router;
