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
import { getStripe } from '../stripe.js';
import {
  APP_REFUND_METADATA,
  acquiredAmount,
  assertRefundable,
  clawbackOwnerShare,
  recordRefund,
} from '../refunds.js';
import { sendEmail, newReservationOwnerEmailHtml } from '../email.js';
import { sendPushToUser } from '../push.js';
import { isNotificationEnabled } from '../notifications.js';
import { env } from '../env.js';
import { getSettings } from '../platformSettings.js';

/** Tentatives d'une réservation prise dans un conflit de sérialisation (P2034). */
const BOOKING_ATTEMPTS = 3;

/** Formats a Date for emails (French locale, date + time). */
function fmtDate(d: Date): string {
  return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'short' }).format(d);
}

function fmtMoney(amount: number): string {
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: env.stripeCurrency.toUpperCase() }).format(amount);
}

/**
 * Draws a 4-digit PIN that no active (unvalidated) code of this concierge is
 * already using. After a few attempts it gives up and returns the last draw:
 * a duplicate is then still possible but astronomically unlikely, and refusing
 * the booking outright would be a worse outcome than a rare ambiguity.
 */
export async function pickPinCode(conciergeId: string): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidate = String(Math.floor(1000 + Math.random() * 9000));
    const clash = await prisma.validationCode.findFirst({
      where: {
        pinCode: candidate,
        isValidated: false,
        reservation: { conciergeId },
      },
      select: { id: true },
    });
    if (!clash) return candidate;
  }
  return String(Math.floor(1000 + Math.random() * 9000));
}

const router = Router();

const createSchema = z.object({
  concierge_id: z.string().uuid(),
  start_date: z.string().datetime(),
  end_date: z.string().datetime(),
  special_requests: z.string().max(1000).optional().nullable(),
});

interface Rates {
  hourly: number;
  daily: number;
  weekly?: number | null;
  monthly?: number | null;
}

/**
 * Server-side price computation. The old client sent `total_amount` directly,
 * which let a user book at any price. We derive it from the concierge's rates and
 * the booked duration, choosing the largest available pricing tier that fits and
 * falling back to a smaller unit when a weekly/monthly rate is not set.
 */
export function computeTotal(start: Date, end: Date, rates: Rates): number {
  const ms = end.getTime() - start.getTime();
  const hours = Math.max(1, Math.ceil(ms / (1000 * 60 * 60)));
  const r2 = (n: number) => Math.round(n * 100) / 100;

  if (hours < 24) return r2(hours * rates.hourly);

  const days = Math.ceil(hours / 24);
  if (days < 7) return r2(days * rates.daily);

  if (days < 30) {
    if (rates.weekly && rates.weekly > 0) return r2(Math.ceil(days / 7) * rates.weekly);
    return r2(days * rates.daily);
  }

  // 30+ days: prefer monthly, then weekly, then daily.
  if (rates.monthly && rates.monthly > 0) return r2(Math.ceil(days / 30) * rates.monthly);
  if (rates.weekly && rates.weekly > 0) return r2(Math.ceil(days / 7) * rates.weekly);
  return r2(days * rates.daily);
}

const reservationInclude = {
  concierge: true,
  cyclist: { include: { profile: true } },
  // `select: { id: true }` suffit : seule la présence compte, et la jointure
  // évite un appel /reviews/can-review par réservation terminée côté client.
  review: { select: { id: true } },
} satisfies Prisma.ReservationInclude;

/**
 * Plafond de la liste. La route n'avait aucune borne : l'agenda propriétaire
 * téléchargeait tout l'historique du compte (88 kio pour deux réservations
 * utiles) à chaque changement de conciergerie. Les appelants qui affichent une
 * fenêtre de temps passent `from`/`to` ; ce plafond protège les autres.
 */
const RESERVATIONS_LIMIT = 500;

/** Borne ISO optionnelle ; une valeur illisible est refusée plutôt qu'ignorée. */
function parseBound(value: unknown, field: string): Date | undefined {
  if (typeof value !== 'string' || value === '') return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new ApiError(400, `Paramètre ${field} invalide`);
  return date;
}

// GET /api/reservations?scope=mine|owner|admin&status=&concierge_id=&from=&to=&limit=
router.get(
  '/',
  authenticate,
  asyncHandler(async (req, res) => {
    const scope = typeof req.query.scope === 'string' ? req.query.scope : 'mine';
    const status = typeof req.query.status === 'string' ? req.query.status.split(',') : undefined;
    const conciergeId = typeof req.query.concierge_id === 'string' ? req.query.concierge_id : undefined;
    const from = parseBound(req.query.from, 'from');
    const to = parseBound(req.query.to, 'to');
    const askedLimit = Number(req.query.limit);
    const limit =
      Number.isFinite(askedLimit) && askedLimit > 0
        ? Math.min(Math.floor(askedLimit), RESERVATIONS_LIMIT)
        : RESERVATIONS_LIMIT;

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
    // Filtre optionnel par conciergerie. Il s'ajoute au scope, qui reste seul
    // garant des droits : un cycliste ne voit toujours que ses réservations, un
    // propriétaire que celles de ses conciergeries.
    if (conciergeId) where = { ...where, conciergeId };
    // Fenêtre de temps : on veut les réservations qui *chevauchent* [from, to),
    // pas seulement celles qui y commencent — un séjour à cheval sur deux mois
    // doit rester visible dans les deux.
    if (to) where = { ...where, startDate: { lt: to } };
    if (from) where = { ...where, endDate: { gt: from } };

    const reservations = await prisma.reservation.findMany({
      where,
      // Quand l'appelant impose déjà la conciergerie, il la connaît : la joindre
      // revenait à répéter le même objet de 26 champs sur chaque ligne.
      include: conciergeId
        ? { cyclist: { include: { profile: true } }, review: { select: { id: true } } }
        : reservationInclude,
      orderBy: { createdAt: 'desc' },
      take: limit,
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
    // Même seuil que `computeTotal` : moins de 24 heures entamées = tarif horaire.
    const billedHours = Math.ceil((end.getTime() - start.getTime()) / 3_600_000);
    if (billedHours < 24 && !(await getSettings()).hourly_enabled) {
      throw new ApiError(403, "La réservation à l'heure est désactivée");
    }

    const concierge = await prisma.conciergeService.findUnique({ where: { id: body.concierge_id } });
    if (!concierge || !concierge.isActive || concierge.approvalStatus !== 'approved') {
      throw new ApiError(404, 'Conciergerie indisponible');
    }

    const total = computeTotal(start, end, {
      hourly: Number(concierge.hourlyRate),
      daily: Number(concierge.dailyRate),
      weekly: concierge.weeklyRate != null ? Number(concierge.weeklyRate) : null,
      monthly: concierge.monthlyRate != null ? Number(concierge.monthlyRate) : null,
    });
    // Keep the PIN unique among this concierge's active codes: check-in resolves a
    // code within one owner's scope, so a duplicate there would make two bookings
    // indistinguishable. Bounded retries — 4 digits leave ample room per concierge.
    const pinCode = await pickPinCode(concierge.id);

    // Anti-overbooking: count + create run in a serializable transaction so two
    // concurrent bookings for the last spot cannot both succeed.
    // Two bookings racing for the same site make PostgreSQL abort one of them
    // (serialization failure, P2034) even when room is left: replay it, so the
    // cyclist gets a real answer — booked, or "no spot left" — never a server error.
    const book = () => prisma.$transaction(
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
    let reservation: Awaited<ReturnType<typeof book>> = null;
    for (let attempt = 1; ; attempt++) {
      try {
        reservation = await book();
        break;
      } catch (err) {
        const conflict = err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2034';
        if (!conflict) throw err;
        if (attempt >= BOOKING_ATTEMPTS) {
          throw new ApiError(409, 'Ce créneau vient de recevoir une autre demande : réessayez');
        }
      }
    }

    emitAvailabilityChanged(concierge.id);

    // Best-effort owner alert: notify the concierge owner of the new reservation, by
    // email and by push, each respecting the owner's per-channel opt-out.
    const [ownerEmailOn, ownerPushOn] = await Promise.all([
      isNotificationEnabled(concierge.ownerId, 'new_reservation', 'email'),
      isNotificationEnabled(concierge.ownerId, 'new_reservation', 'push'),
    ]);
    if (ownerEmailOn || ownerPushOn) {
      const cyclistName = reservation!.cyclist?.profile?.fullName ?? 'Un cycliste';
      if (ownerEmailOn) {
        const ownerProfile = await prisma.profile.findUnique({ where: { id: concierge.ownerId } });
        if (ownerProfile?.email) {
          await sendEmail({
            to: ownerProfile.email,
            subject: `Nouvelle réservation — ${concierge.name}`,
            html: newReservationOwnerEmailHtml({
              ownerName: ownerProfile.fullName ?? '',
              conciergeName: concierge.name,
              cyclistName,
              start: fmtDate(start),
              end: fmtDate(end),
              total: fmtMoney(total),
            }),
          });
        }
      }
      if (ownerPushOn) {
        await sendPushToUser(concierge.ownerId, {
          title: 'Nouvelle réservation',
          body: `${cyclistName} a réservé ${concierge.name} (${fmtMoney(total)}).`,
          url: '/owner',
        });
      }
    }

    res.status(201).json(serializeReservation(reservation));
  }),
);

// POST /api/reservations/:id/cancel — cyclist/admin cancels; applies the concierge's
// cancellation policy (full refund before the cutoff, fee retained after).
router.post(
  '/:id/cancel',
  authenticate,
  asyncHandler(async (req, res) => {
    const reservation = await prisma.reservation.findUnique({
      where: { id: req.params.id },
      include: { concierge: true, commission: { include: { payout: true } } },
    });
    if (!reservation) throw new ApiError(404, 'Réservation introuvable');

    const isCyclist = reservation.cyclistId === req.user!.id;
    const isAdmin = req.user!.role === 'admin';
    if (!isCyclist && !isAdmin) throw new ApiError(403, 'Accès refusé');
    if (['in_progress', 'completed', 'cancelled'].includes(reservation.status)) {
      throw new ApiError(400, 'Cette réservation ne peut plus être annulée');
    }

    // Unpaid (pending) reservations cancel for free — no payment involved. Une réservation
    // déjà remboursée en partie (litige) reste payée pour le reste : la politique s'y applique.
    if (!['paid', 'partially_refunded'].includes(reservation.paymentStatus)) {
      const updated = await prisma.reservation.update({
        where: { id: reservation.id },
        data: { status: 'cancelled' },
        include: reservationInclude,
      });
      emitAvailabilityChanged(updated.conciergeId);
      return res.json({ ...serializeReservation(updated), refund_amount: 0, cancellation_fee: 0 });
    }

    // Paid reservation: apply the policy to what is still acquired. Free (full refund)
    // before the cutoff, otherwise the owner's cancellation fee rate is retained.
    const hoursUntilStart = (reservation.startDate.getTime() - Date.now()) / 3_600_000;
    const cutoff = reservation.concierge.cancellationCutoffHours;
    const feeRate = hoursUntilStart >= cutoff ? 0 : Math.min(1, Number(reservation.concierge.cancellationFeeRate));
    const refundAmount = Math.round(acquiredAmount(reservation) * (1 - feeRate) * 100) / 100;

    assertRefundable(reservation);
    // P1-14 : part hôte déjà versée ⇒ reprise sur son transfert avant de rembourser.
    const clawbackId = await clawbackOwnerShare(reservation, refundAmount, 'prorata');
    const stripe = getStripe();
    if (stripe && reservation.paymentIntentId && refundAmount > 0) {
      try {
        await stripe.refunds.create({
          payment_intent: reservation.paymentIntentId,
          amount: Math.round(refundAmount * 100),
          metadata: APP_REFUND_METADATA,
        });
      } catch {
        throw new ApiError(502, 'Le remboursement Stripe a échoué');
      }
    }

    // P1-9/P1-10 : une seule règle de 0 à 100 % de frais. Les frais retenus se partagent
    // au prorata (l'hôte garde sa part nette), la part plateforme est écrite en
    // `cancellation_fee`, et un remboursement partiel laisse `partially_refunded`.
    const { updated, cancellationFee } = await prisma.$transaction(async (tx) => {
      const result = await recordRefund(tx, {
        reservation,
        refund: refundAmount,
        rule: 'prorata',
        cancellation: true,
        clawbackId,
        description: refundAmount > 0 ? 'Annulation avec remboursement' : 'Annulation sans remboursement (frais 100 %)',
      });
      const r = await tx.reservation.findUniqueOrThrow({ where: { id: reservation.id }, include: reservationInclude });
      return { updated: r, cancellationFee: result.cancellationFee };
    });
    emitAvailabilityChanged(updated.conciergeId);
    res.json({
      ...serializeReservation(updated),
      refund_amount: refundAmount,
      cancellation_fee: cancellationFee,
    });
  }),
);

export default router;
