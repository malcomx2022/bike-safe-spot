import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma.js';
import { ApiError, asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/authorize.js';
import { validateBody } from '../middleware/validate.js';
import { serializeValidationCode } from '../serializers.js';
import { emitAvailabilityChanged } from '../events.js';

const router = Router();

// GET /api/validation/reservation/:reservationId — cyclist(owner of reservation)/owner/admin
router.get(
  '/reservation/:reservationId',
  authenticate,
  asyncHandler(async (req, res) => {
    const code = await prisma.validationCode.findUnique({
      where: { reservationId: req.params.reservationId },
      include: { reservation: { include: { concierge: true } } },
    });
    if (!code) throw new ApiError(404, 'Code de validation introuvable');
    const r = code.reservation;
    const allowed =
      r.cyclistId === req.user!.id ||
      r.concierge.ownerId === req.user!.id ||
      req.user!.role === 'admin';
    if (!allowed) throw new ApiError(403, 'Accès refusé');
    res.json(serializeValidationCode(code));
  }),
);

async function validateAndConsume(field: 'pinCode' | 'qrCode', value: string, userId: string, role: string) {
  // A PIN is only 4 digits, so the same value legitimately exists on several
  // active reservations across the platform. Looking it up globally would hand
  // back someone else's booking — the owner presenting a valid code would be
  // told it is not theirs. Scope the search to the caller's own concierges;
  // PINs are unique among a concierge's active codes (see routes/reservations).
  const scope =
    role === 'admin' ? {} : { reservation: { concierge: { ownerId: userId } } };
  const matches = await prisma.validationCode.findMany({
    where: { [field]: value, isValidated: false, ...scope },
    include: { reservation: { include: { concierge: true } } },
    take: 2,
  });
  if (matches.length > 1) {
    // Only reachable for an admin, who is not scoped to one owner.
    throw new ApiError(409, 'Ce code correspond à plusieurs réservations : utilisez le QR code');
  }
  const code = matches[0];
  if (!code) {
    throw new ApiError(404, field === 'pinCode' ? 'Code PIN introuvable ou déjà utilisé' : 'QR code introuvable ou déjà utilisé');
  }
  if (code.reservation.concierge.ownerId !== userId && role !== 'admin') {
    throw new ApiError(403, 'Cette réservation ne concerne pas votre conciergerie');
  }
  if (code.reservation.status === 'cancelled') {
    throw new ApiError(409, 'Cette réservation a été annulée');
  }
  // Le code de validation est créé dès la réservation, donc avant le paiement :
  // sans ce contrôle, un dépôt pourrait être validé sur une réservation impayée.
  if (code.reservation.paymentStatus !== 'paid') {
    throw new ApiError(409, "Cette réservation n'est pas payée");
  }
  const updated = await prisma.$transaction(async (tx) => {
    const v = await tx.validationCode.update({
      where: { id: code.id },
      data: { isValidated: true, validatedAt: new Date(), validatedById: userId },
    });
    // Mark reservation as in progress at check-in.
    await tx.reservation.update({
      where: { id: code.reservationId },
      data: { status: 'in_progress' },
    });
    return v;
  });
  return updated;
}

// POST /api/validation/check-in/pin — owner validates a PIN
router.post(
  '/check-in/pin',
  authenticate,
  requireRole('owner', 'admin'),
  validateBody(z.object({ pin_code: z.string().trim().length(4).regex(/^\d{4}$/, 'Le code PIN doit contenir 4 chiffres') })),
  asyncHandler(async (req, res) => {
    const code = await validateAndConsume('pinCode', req.body.pin_code, req.user!.id, req.user!.role);
    res.json(serializeValidationCode(code));
  }),
);

// POST /api/validation/check-in/qr — owner validates a QR code
router.post(
  '/check-in/qr',
  authenticate,
  requireRole('owner', 'admin'),
  validateBody(z.object({ qr_code: z.string().trim().min(1).max(200) })),
  asyncHandler(async (req, res) => {
    const code = await validateAndConsume('qrCode', req.body.qr_code, req.user!.id, req.user!.role);
    res.json(serializeValidationCode(code));
  }),
);

// POST /api/validation/check-out — owner checks a cyclist out; an overstay is recorded, not billed
router.post(
  '/check-out',
  authenticate,
  requireRole('owner', 'admin'),
  validateBody(z.object({ reservation_id: z.string().uuid() })),
  asyncHandler(async (req, res) => {
    const reservation = await prisma.reservation.findUnique({
      where: { id: req.body.reservation_id },
      include: { concierge: true },
    });
    if (!reservation) throw new ApiError(404, 'Réservation introuvable');
    if (reservation.concierge.ownerId !== req.user!.id && req.user!.role !== 'admin') {
      throw new ApiError(403, 'Accès refusé');
    }
    // Un check-out ne concerne qu'un vélo effectivement déposé : `in_progress`
    // n'est atteint que par un check-in, lui-même réservé aux réservations
    // payées. Sans ce contrôle, un check-out pouvait clôturer une réservation
    // impayée, ressusciter une annulation, ou être rejoué — chaque appel
    // ajoutant une nouvelle fois le surcoût au montant total.
    if (reservation.status !== 'in_progress') {
      throw new ApiError(
        409,
        reservation.status === 'completed'
          ? 'Cette réservation a déjà fait l\'objet d\'un check-out'
          : "Cette réservation n'est pas en cours",
      );
    }

    const now = new Date();
    const endDate = new Date(reservation.endDate);
    const overstayHours =
      now > endDate ? Math.ceil((now.getTime() - endDate.getTime()) / (1000 * 60 * 60)) : 0;
    const surcharge = Math.round(overstayHours * Number(reservation.concierge.hourlyRate) * 100) / 100;

    // P1-8 : le dépassement est constaté, pas encaissé. Il ne rejoint donc ni le montant
    // payé (`totalAmount`, celui du reçu), ni la commission, ni le grand-livre : l'hôte le
    // règle avec le cycliste. `billable: false` le dit à l'appelant.
    await prisma.reservation.update({
      where: { id: reservation.id },
      data: {
        status: 'completed',
        overstayAmount: overstayHours > 0 ? surcharge : null,
        overstayHours: overstayHours > 0 ? overstayHours : null,
      },
    });
    emitAvailabilityChanged(reservation.conciergeId);
    res.json({ success: true, surcharge, overstay_hours: overstayHours, billable: false });
  }),
);

export default router;
