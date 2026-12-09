import { Router, type Request, type RequestHandler } from 'express';
import { bookedRates, bookedTermsOf, cancellationFeeRateAt } from '../bookingTerms.js';
import multer from 'multer';
import { z } from 'zod';
import { computeTotal, billedHours } from '../pricing.js';
import { Prisma } from '@prisma/client';
import { prisma } from '../prisma.js';
import { ApiError, asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { validateBody } from '../middleware/validate.js';
import { serializeReservation } from '../serializers.js';
import { computeOccupancy } from '../availability.js';
import { emitAvailabilityChanged } from '../events.js';
import { getStripe } from '../stripe.js';
import { acquiredAmount, assertNotPassPeriod, recordRefund, refundReservation } from '../refunds.js';
import { sendEmail, newReservationOwnerEmailHtml, hostDecisionEmailHtml, noShowContactEmailHtml } from '../email.js';
import {
  CONTACT_CHANNELS,
  MAX_CONTACT_ATTEMPTS,
  NO_SHOW_CONTACTS_REQUIRED,
  countContactAttempts,
} from '../noShow.js';
import { recordAudit } from '../audit.js';
import { sendPushToUser } from '../push.js';
import { isNotificationEnabled } from '../notifications.js';
import { env } from '../env.js';
import { getSettings } from '../platformSettings.js';
import { hostPenaltyAmount, recordHostPenalty } from '../penalties.js';
import { assertNoOverstayRestriction, notifyOverstay } from '../overstay.js';
import { afterHostCancellation, assertSiteBookable, assertSiteNotClosed } from '../sanctions.js';
import {
  EVIDENCE_MAX_BYTES,
  EVIDENCE_MIME,
  deleteEvidence,
  evidenceContentType,
  openEvidence,
  putEvidence,
  reencodeEvidence,
} from '../evidence.js';

/** Tentatives d'une réservation prise dans un conflit de sérialisation (P2034). */
const BOOKING_ATTEMPTS = 5;
/**
 * Lot P : attente aléatoire et croissante avant de rejouer. Rejouées aussitôt, les demandes
 * perdantes se heurtaient de nouveau entre elles et, sous charge, épuisaient leurs essais :
 * 409 « réessayez » alors qu'il restait de la place (vu en CI, `concurrency.test.ts`).
 */
const bookingBackoff = (attempt: number) =>
  new Promise((resolve) => setTimeout(resolve, attempt * (10 + Math.random() * 40)));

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

// Barème : `pricing.ts` (copié par le front, `src/lib/pricing.ts`).
export { computeTotal } from '../pricing.js';

/** Parts encore acquises d'une vente : leur somme est ce qui reste payé (`acquiredAmount`). */
const ACQUIRED_SELECT = { platformAmount: true, ownerPayoutAmount: true, status: true } as const;

const reservationInclude = {
  concierge: true,
  cyclist: { include: { profile: true } },
  // `select: { id: true }` suffit : seule la présence compte, et la jointure
  // évite un appel /reviews/can-review par réservation terminée côté client.
  review: { select: { id: true } },
  // P1-11 : l'hôte voit combien de tentatives de contact il a tracées avant le constat.
  _count: { select: { noShowContacts: true } },
  // Lot I : ce qui reste payé (`acquired_amount`), base de la pénalité annoncée à l'hôte.
  commission: { select: ACQUIRED_SELECT },
} satisfies Prisma.ReservationInclude;

/**
 * Plafond de la liste. La route n'avait aucune borne : l'agenda propriétaire
 * téléchargeait tout l'historique du compte (88 kio pour deux réservations
 * utiles) à chaque changement de conciergerie. Les appelants qui affichent une
 * fenêtre de temps passent `from`/`to` ; ce plafond protège les autres.
 */
const RESERVATIONS_LIMIT = 500;

/**
 * Lot J — volets de paiement de la liste (`?payment=`), mêmes règles que l'écran Paiements :
 * - `due` : à régler (réservation impayée non annulée, ou dépassement en attente) ;
 * - `history` : encaissé, même remboursé ensuite (réservation ou dépassement) ;
 * - `disputable` : contestable (payée, remboursement partiel inclus).
 */
const PAYMENT_FILTERS = {
  due: { OR: [{ paymentStatus: 'pending', status: { not: 'cancelled' } }, { overstayStatus: 'pending' }] },
  history: {
    OR: [
      { paymentStatus: { in: ['paid', 'partially_refunded', 'refunded'] } },
      { overstayStatus: { in: ['paid', 'partially_refunded', 'refunded'] } },
    ],
  },
  disputable: { paymentStatus: { in: ['paid', 'partially_refunded'] } },
} satisfies Record<string, Prisma.ReservationWhereInput>;

/** Borne ISO optionnelle ; une valeur illisible est refusée plutôt qu'ignorée. */
function parseBound(value: unknown, field: string): Date | undefined {
  if (typeof value !== 'string' || value === '') return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new ApiError(400, `Paramètre ${field} invalide`);
  return date;
}

/**
 * Filtre de `GET /reservations` et de `GET /reservations/counts` (Lot H) : le même
 * périmètre (scope, statut, conciergerie, fenêtre), pour qu'un compte dise toujours combien
 * de lignes la liste aurait sans son plafond.
 */
function reservationListWhere(req: Request): { where: Prisma.ReservationWhereInput; conciergeId?: string } {
  const scope = typeof req.query.scope === 'string' ? req.query.scope : 'mine';
  const status = typeof req.query.status === 'string' ? req.query.status.split(',') : undefined;
  const conciergeId = typeof req.query.concierge_id === 'string' ? req.query.concierge_id : undefined;
  const from = parseBound(req.query.from, 'from');
  const to = parseBound(req.query.to, 'to');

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
  // Lot J : volet de paiement, calculé en base pour que « À payer » soit toujours complet et
  // que l'historique se pagine sans trier côté client une liste plafonnée.
  const payment = req.query.payment;
  if (payment !== undefined) {
    if (typeof payment !== 'string' || !Object.hasOwn(PAYMENT_FILTERS, payment)) {
      throw new ApiError(400, 'Filtre de paiement inconnu');
    }
    where = { AND: [where, PAYMENT_FILTERS[payment as keyof typeof PAYMENT_FILTERS]] };
  }

  return { where, conciergeId };
}

// GET /api/reservations?scope=mine|owner|admin&status=&concierge_id=&from=&to=&payment=due|history|disputable&limit=&offset=
router.get(
  '/',
  authenticate,
  asyncHandler(async (req, res) => {
    const { where, conciergeId } = reservationListWhere(req);
    const askedLimit = Number(req.query.limit);
    const limit =
      Number.isFinite(askedLimit) && askedLimit > 0
        ? Math.min(Math.floor(askedLimit), RESERVATIONS_LIMIT)
        : RESERVATIONS_LIMIT;
    // Lot J : page suivante d'une liste plus longue que le plafond (« Afficher plus »).
    const askedOffset = Number(req.query.offset ?? 0);
    if (!Number.isInteger(askedOffset) || askedOffset < 0) throw new ApiError(400, 'offset invalide');

    const reservations = await prisma.reservation.findMany({
      where,
      // Quand l'appelant impose déjà la conciergerie, il la connaît : la joindre
      // revenait à répéter le même objet de 26 champs sur chaque ligne.
      // L'agenda de l'hôte passe par ici (P1-11) : sans le compte des tentatives de
      // contact, il croyait n'en avoir aucune et n'offrait jamais la non-présentation.
      include: conciergeId
        ? {
            cyclist: { include: { profile: true } },
            review: { select: { id: true } },
            _count: { select: { noShowContacts: true } },
            commission: { select: ACQUIRED_SELECT },
          }
        : reservationInclude,
      // `id` départage deux créations simultanées : sans lui, une ligne pourrait passer
      // d'une page à l'autre et apparaître deux fois (ou jamais).
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
      skip: askedOffset,
    });
    res.json(reservations.map(serializeReservation));
  }),
);

// GET /api/reservations/counts — mêmes filtres que la liste (Lot H) : `{ total, by_status }`
// calculés en base. La liste est plafonnée (RESERVATIONS_LIMIT) : un écran qui affiche un
// total ou des onglets le lit ici, jamais sur la longueur de la liste reçue.
router.get(
  '/counts',
  authenticate,
  asyncHandler(async (req, res) => {
    const { where } = reservationListWhere(req);
    const groups = await prisma.reservation.groupBy({ by: ['status'], where, _count: { _all: true } });
    const byStatus: Record<string, number> = {};
    let total = 0;
    for (const g of groups) {
      byStatus[g.status] = g._count._all;
      total += g._count._all;
    }
    res.json({ total, by_status: byStatus, limit: RESERVATIONS_LIMIT });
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

/** Retard accepté sur l'heure de début à la création (minutes). */
export const RESERVATION_START_TOLERANCE_MINUTES = 15;

/**
 * Lot AG (décision M1) : passé ce même délai après l'heure de début, une réservation **payée**
 * ne s'annule plus par le cycliste — une absence suit le chemin de la non-présentation (frais
 * plafonnés, contacts tracés, constat de l'hôte). Sinon l'annulation, au taux de la politique
 * (0 % par défaut), remboursait tout au cycliste absent, même après la fin du créneau. Reprise
 * par `cyclistCanCancel` (src/lib/reservationStatus.ts) : à modifier des deux côtés.
 */
export function cyclistCancelClosed(startDate: Date, now: Date = new Date()): boolean {
  return now.getTime() > startDate.getTime() + RESERVATION_START_TOLERANCE_MINUTES * 60_000;
}

export const CYCLIST_CANCEL_CLOSED_MESSAGE =
  'Le créneau a commencé : cette réservation ne peut plus être annulée. Une absence est traitée comme une non-présentation.';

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
    // Un créneau ne se réserve pas après coup : il occuperait une place déjà passée et
    // ouvrirait d'emblée le délai de non-présentation. Tolérance pour « j'arrive » et
    // pour l'écart d'horloge du navigateur.
    if (start.getTime() < Date.now() - RESERVATION_START_TOLERANCE_MINUTES * 60_000) {
      throw new ApiError(400, 'Le début de la réservation est déjà passé');
    }
    // Même seuil que `computeTotal` : moins de 24 heures entamées = tarif horaire.
    if (billedHours(start, end) < 24 && !(await getSettings()).hourly_enabled) {
      throw new ApiError(403, "La réservation à l'heure est désactivée");
    }

    const concierge = await prisma.conciergeService.findUnique({ where: { id: body.concierge_id } });
    if (concierge) assertSiteNotClosed(concierge);
    if (!concierge || !concierge.isActive || concierge.approvalStatus !== 'approved') {
      throw new ApiError(404, 'Conciergerie indisponible');
    }
    // Recouvrement et sanctions (DECISIONS_JURIDIQUES § 7.1, 7.3).
    assertSiteBookable(concierge);
    await assertNoOverstayRestriction(req.user!.id);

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
            ...bookedTermsOf(concierge),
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
        await bookingBackoff(attempt);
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

    // Une période de pass est réglée par la facture de l'abonnement : elle ne s'annule pas,
    // le pass se résilie (« Mes pass »).
    assertNotPassPeriod(reservation);

    // Unpaid (pending) reservations cancel for free — no payment involved. Une réservation
    // déjà remboursée en partie (litige) reste payée pour le reste : la politique s'y applique.
    if (!['paid', 'partially_refunded'].includes(reservation.paymentStatus)) {
      // Le paiement ouvert est annulé **avant** la réservation (même ordre que l'expiration et
      // l'annulation par l'hôte) : sinon il pourrait aboutir après coup, sans réservation.
      const stripe = getStripe();
      if (stripe && reservation.paymentIntentId) {
        const intent = await stripe.paymentIntents.retrieve(reservation.paymentIntentId);
        if (['succeeded', 'processing'].includes(intent.status)) {
          throw new ApiError(409, 'Un paiement est en cours sur cette réservation : réessayez dans un instant');
        }
        if (intent.status !== 'canceled') await stripe.paymentIntents.cancel(intent.id);
      }
      const claimed = await prisma.reservation.updateMany({
        where: { id: reservation.id, status: { in: ['pending', 'confirmed'] }, paymentStatus: reservation.paymentStatus },
        data: { status: 'cancelled' },
      });
      if (claimed.count === 0) throw new ApiError(409, 'Cette réservation vient de changer : rechargez-la');
      const updated = await prisma.reservation.findUniqueOrThrow({ where: { id: reservation.id }, include: reservationInclude });
      emitAvailabilityChanged(updated.conciergeId);
      return res.json({ ...serializeReservation(updated), refund_amount: 0, cancellation_fee: 0 });
    }

    // Lot AG : réservation payée, créneau commencé depuis plus de 15 min ⇒ plus d'annulation par
    // le cycliste (un admin garde la main). Revérifié dans `plan`, sur l'état frais.
    const cyclistOnly = !isAdmin;
    if (cyclistOnly && cyclistCancelClosed(reservation.startDate)) {
      throw new ApiError(409, CYCLIST_CANCEL_CLOSED_MESSAGE);
    }

    // Paid reservation: apply the policy to what is still acquired. Free (full refund)
    // before the cutoff, otherwise the owner's cancellation fee rate is retained.
    // P1-9/P1-10 : une seule règle de 0 à 100 % de frais. Les frais retenus se partagent
    // au prorata (l'hôte garde sa part nette), la part plateforme est écrite en
    // `cancellation_fee`, et un remboursement partiel laisse `partially_refunded`.
    // Lot A : calcul, Stripe et écriture sous le verrou de la réservation (double clic sûr).
    const { updated, refundAmount, cancellationFee } = await refundReservation({
      reservationId: reservation.id,
      load: (tx) =>
        tx.reservation.findUnique({
          where: { id: reservation.id },
          include: { concierge: true, commission: { include: { payout: true } } },
        }),
      plan: (r) => {
        if (['in_progress', 'completed', 'cancelled'].includes(r.status) || !['paid', 'partially_refunded'].includes(r.paymentStatus)) {
          throw new ApiError(409, 'Cette réservation vient de changer : rechargez-la');
        }
        if (cyclistOnly && cyclistCancelClosed(r.startDate)) throw new ApiError(409, CYCLIST_CANCEL_CLOSED_MESSAGE);
        // Politique acceptée en réservant (lot F), jamais celle de la fiche aujourd'hui.
        const feeRate = cancellationFeeRateAt(r);
        return { refund: Math.round(acquiredAmount(r) * (1 - feeRate) * 100) / 100, rule: 'prorata' };
      },
      write: async (tx, r, refund, stripeIds) => {
        const result = await recordRefund(tx, {
          reservation: r,
          refund,
          rule: 'prorata',
          cancellation: true,
          ...stripeIds,
          description: refund > 0 ? 'Annulation avec remboursement' : 'Annulation sans remboursement (frais 100 %)',
        });
        const fresh = await tx.reservation.findUniqueOrThrow({ where: { id: r.id }, include: reservationInclude });
        return { updated: fresh, refundAmount: refund, cancellationFee: result.cancellationFee };
      },
    });
    emitAvailabilityChanged(updated.conciergeId);
    res.json({
      ...serializeReservation(updated),
      refund_amount: refundAmount,
      cancellation_fee: cancellationFee,
    });
  }),
);

const DAY_HOURS = 24;
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Durée réservée, en heures. */
const bookedHours = (r: { startDate: Date; endDate: Date }) =>
  (r.endDate.getTime() - r.startDate.getTime()) / 3_600_000;

/** Délai de grâce avant de constater une non-présentation : 2 h, ou 24 h au-delà d'une journée. */
export function noShowGraceHours(r: { startDate: Date; endDate: Date }): number {
  return bookedHours(r) <= DAY_HOURS ? 2 : 24;
}

/**
 * Frais de non-présentation (DECISIONS_JURIDIQUES §2.2), jamais plus que ce qui reste payé
 * (`paid` : le reste acquis, Lot Q) :
 * - jusqu'à 24 h : la première heure ou 50 % du montant, 5 € au moins ;
 * - au-delà : le premier jour ou 25 % du montant, dans la limite de 7 jours.
 * Le solde est remboursé : une retenue de tout le montant serait une clause pénale excessive.
 *
 * Décision 2 : ce barème complet suppose que l'hôte joigne une photo de l'emplacement vide et
 * atteste qu'elle ne montre ni personne, ni plaque, ni vélo d'un tiers. Sans photo, les frais
 * sont plafonnés à la première heure (≤ 24 h) ou au premier jour (> 24 h). La photo n'emporte
 * aucune décision automatique : elle sert seulement à trancher une contestation.
 */
export function noShowFee(
  r: { startDate: Date; endDate: Date },
  paid: number,
  rates: { hourly: number; daily: number },
  { photo }: { photo: boolean },
): number {
  const short = bookedHours(r) <= DAY_HOURS;
  let fee = short
    ? Math.max(rates.hourly, 0.5 * paid, 5)
    : Math.min(7 * rates.daily, Math.max(rates.daily, 0.25 * paid));
  if (!photo) fee = Math.min(fee, short ? rates.hourly : rates.daily);
  return round2(Math.min(paid, fee));
}

const hostDecisionInclude = {
  concierge: true,
  commission: { include: { payout: true } },
  cyclist: { include: { profile: true } },
} satisfies Prisma.ReservationInclude;

/** Réservation sur laquelle l'appelant peut décider : hôte du site ou admin. */
async function loadForHost(id: string, user: { id: string; role: string }) {
  const reservation = await prisma.reservation.findUnique({ where: { id }, include: hostDecisionInclude });
  if (!reservation) throw new ApiError(404, 'Réservation introuvable');
  if (reservation.concierge.ownerId !== user.id && user.role !== 'admin') {
    throw new ApiError(403, 'Accès refusé');
  }
  return reservation;
}
type HostReservation = Awaited<ReturnType<typeof loadForHost>>;

/**
 * Rend `refund` au cycliste et clôt la réservation : même ordre que l'annulation du
 * cycliste — garde du lot en cours, reprise de la part hôte déjà versée (P1-14),
 * remboursement Stripe, puis l'écriture unique `recordRefund` avec les champs de la décision.
 */
async function refundAndClose(
  reservation: HostReservation,
  /** Montant rendu, calculé sur la réservation relue sous verrou (Lot A). */
  refundOf: (r: HostReservation) => number,
  description: (refund: number) => string,
  decision: Prisma.ReservationUpdateInput,
  /**
   * Pénalité de l'hôte, écrite avec l'annulation : ni l'une sans l'autre. Calculée sur la
   * réservation relue sous verrou (Lot I : sur ce qui reste payé).
   */
  penaltyOf?: (r: HostReservation) => number,
) {
  return refundReservation({
    reservationId: reservation.id,
    load: (tx) => tx.reservation.findUnique({ where: { id: reservation.id }, include: hostDecisionInclude }),
    plan: (r) => {
      // Une décision prise sur un état périmé (double clic, annulation du cycliste entre-temps)
      // n'est pas rejouée sur le nouvel état.
      if (!['pending', 'confirmed'].includes(r.status) || !['paid', 'partially_refunded'].includes(r.paymentStatus)) {
        throw new ApiError(409, 'Cette réservation vient de changer : rechargez-la');
      }
      return { refund: refundOf(r), rule: 'prorata' };
    },
    write: async (tx, r, refund, stripeIds) => {
      // Lot I : pénalité calculée sur l'état relu sous verrou, avant l'écriture du remboursement.
      const penalty = penaltyOf ? penaltyOf(r) : 0;
      const result = await recordRefund(tx, {
        reservation: r,
        refund,
        rule: 'prorata',
        cancellation: true,
        ...stripeIds,
        description: description(refund),
      });
      const updated = await tx.reservation.update({
        where: { id: r.id },
        data: decision,
        include: reservationInclude,
      });
      await recordHostPenalty(tx, {
        ownerId: r.concierge.ownerId,
        reservationId: r.id,
        amount: penalty,
      });
      return { updated, refund, fee: result.cancellationFee, penalty };
    },
  });
}

/** Prévient le cycliste (transactionnel : pas soumis aux préférences de notification). */
async function notifyCyclist(
  reservation: HostReservation,
  kind: 'owner_cancel' | 'no_show',
  refund: number,
  extra: { reason?: string; fee?: number } = {},
) {
  const profile = reservation.cyclist?.profile;
  if (!profile?.email) return;
  await sendEmail({
    to: profile.email,
    subject:
      kind === 'no_show'
        ? `Non-présentation — ${reservation.concierge.name}`
        : `Réservation annulée par l'hôte — ${reservation.concierge.name}`,
    html: hostDecisionEmailHtml({
      cyclistName: profile.fullName ?? '',
      conciergeName: reservation.concierge.name,
      start: fmtDate(reservation.startDate),
      kind,
      reason: extra.reason,
      refund: fmtMoney(refund),
      fee: extra.fee != null ? fmtMoney(extra.fee) : undefined,
      hasRefund: refund > 0,
    }),
  });
}

// POST /api/reservations/:id/overstay/waive — l'hôte (ou un admin) renonce au dépassement
// constaté au check-out (geste commercial, erreur d'horaire). Seul un dépassement encore dû
// s'abandonne : une fois encaissé, c'est un remboursement, pas une remise.
router.post(
  '/:id/overstay/waive',
  authenticate,
  validateBody(z.object({ reason: z.string().trim().min(3).max(500) })),
  asyncHandler(async (req, res) => {
    const reservation = await loadForHost(req.params.id, req.user!);
    if (reservation.overstayStatus !== 'pending') {
      throw new ApiError(
        409,
        reservation.overstayStatus === 'paid' ? 'Ce dépassement est déjà réglé' : 'Aucun dépassement à abandonner',
      );
    }
    // Le paiement ouvert est annulé **avant** la remise (même ordre que l'expiration des
    // impayés) : un paiement abouti ou en cours l'emporte, on n'abandonne pas une somme reçue.
    const stripe = getStripe();
    if (stripe && reservation.overstayPaymentIntentId) {
      const intent = await stripe.paymentIntents.retrieve(reservation.overstayPaymentIntentId);
      if (intent.status === 'succeeded' || intent.status === 'processing') {
        throw new ApiError(409, 'Le paiement de ce dépassement est en cours ou abouti');
      }
      if (intent.status !== 'canceled') await stripe.paymentIntents.cancel(intent.id);
    }
    const claim = await prisma.reservation.updateMany({
      where: { id: reservation.id, overstayStatus: 'pending' },
      data: { overstayStatus: 'waived' },
    });
    if (claim.count === 0) throw new ApiError(409, 'Ce dépassement vient d\'être réglé');

    await recordAudit({
      actorId: req.user!.id,
      action: 'overstay.waive',
      targetType: 'reservation',
      targetId: reservation.id,
      metadata: {
        reason: req.body.reason,
        amount: Number(reservation.overstayAmount ?? 0),
        hours: reservation.overstayHours,
        concierge_id: reservation.conciergeId,
        by_admin: req.user!.role === 'admin',
      },
      ip: req.ip,
    });
    await notifyOverstay(reservation, 'waived');
    const updated = await prisma.reservation.findUniqueOrThrow({ where: { id: reservation.id }, include: reservationInclude });
    res.json(serializeReservation(updated));
  }),
);

const ownerCancelSchema = z.object({ reason: z.string().trim().min(3).max(500) });

// POST /api/reservations/:id/owner-cancel — l'hôte (ou un admin) annule une réservation
// avant le dépôt. Le service n'est pas rendu : le cycliste est remboursé de tout ce qu'il
// a payé, commission comprise (C. conso. L216-3). La pénalité de l'hôte n'est pas gérée ici.
router.post(
  '/:id/owner-cancel',
  authenticate,
  validateBody(ownerCancelSchema),
  asyncHandler(async (req, res) => {
    const { reason } = req.body as z.infer<typeof ownerCancelSchema>;
    const reservation = await loadForHost(req.params.id, req.user!);
    if (!['pending', 'confirmed'].includes(reservation.status)) {
      throw new ApiError(409, "Cette réservation ne peut plus être annulée par l'hôte");
    }
    if (reservation.paymentStatus === 'refunded') {
      throw new ApiError(409, 'Cette réservation est déjà remboursée');
    }
    const decision = { cancelledBy: 'owner', cancellationReason: reason };

    let updated;
    let refund = 0;
    let penalty = 0;
    if (['paid', 'partially_refunded'].includes(reservation.paymentStatus)) {
      // Pénalité contractuelle de l'hôte, due à la plateforme et jamais prise sur le
      // remboursement du cycliste. Un admin qui annule à la place de l'hôte (incident,
      // décision de la plateforme) n'en déclenche pas.
      // Lot I : la pénalité porte sur ce qui reste payé au moment de l'annulation (après un
      // geste ou un litige, le reste), relu sous verrou avec le remboursement — jamais sur le
      // montant initial.
      const rule = reservation.concierge.ownerId === req.user!.id ? await getSettings() : null;
      // Tout ce qui reste acquis : après un remboursement partiel (litige), le reste.
      ({ updated, refund, penalty } = await refundAndClose(
        reservation,
        (r) => acquiredAmount(r),
        () => "Annulation par l'hôte — remboursement intégral",
        decision,
        rule ? (r) => hostPenaltyAmount(acquiredAmount(r), rule) : undefined,
      ));
    } else {
      // Pas encore payée : rien à rembourser, mais un paiement ouvert ne doit pas aboutir après coup.
      const stripe = getStripe();
      if (stripe && reservation.paymentIntentId) {
        const intent = await stripe.paymentIntents.retrieve(reservation.paymentIntentId);
        if (['succeeded', 'processing'].includes(intent.status)) {
          throw new ApiError(409, 'Un paiement est en cours sur cette réservation : réessayez dans un instant');
        }
        if (intent.status !== 'canceled') await stripe.paymentIntents.cancel(intent.id);
      }
      const claimed = await prisma.reservation.updateMany({
        where: { id: reservation.id, status: 'pending', paymentStatus: reservation.paymentStatus },
        data: { status: 'cancelled', ...decision },
      });
      if (claimed.count === 0) throw new ApiError(409, 'Cette réservation vient de changer : rechargez-la');
      updated = await prisma.reservation.findUniqueOrThrow({ where: { id: reservation.id }, include: reservationInclude });
    }

    emitAvailabilityChanged(reservation.conciergeId);
    await recordAudit({
      actorId: req.user!.id,
      action: 'reservation.owner_cancel',
      targetType: 'reservation',
      targetId: reservation.id,
      metadata: {
        reason,
        refund_amount: refund,
        host_penalty: penalty,
        concierge_id: reservation.conciergeId,
        by_admin: req.user!.role === 'admin',
      },
      ip: req.ip,
    });
    await notifyCyclist(reservation, 'owner_cancel', refund, { reason });
    // Annulations répétées (§ 7.3) : avertissement automatique au seuil, best-effort.
    if (penalty > 0) await afterHostCancellation(reservation.conciergeId);
    res.json({ ...serializeReservation(updated), refund_amount: refund, cancellation_fee: 0, host_penalty: penalty });
  }),
);

const contactSchema = z.object({
  channel: z.enum(CONTACT_CHANNELS),
  note: z.string().trim().max(500).optional(),
});

// GET /api/reservations/:id/contact-attempts — tentatives de contact tracées (hôte du site ou admin).
router.get(
  '/:id/contact-attempts',
  authenticate,
  asyncHandler(async (req, res) => {
    const reservation = await loadForHost(req.params.id, req.user!);
    const rows = await prisma.noShowContact.findMany({
      where: { reservationId: reservation.id },
      orderBy: { createdAt: 'asc' },
    });
    res.json(rows.map((c) => ({ id: c.id, channel: c.channel, note: c.note, created_at: c.createdAt.toISOString() })));
  }),
);

// POST /api/reservations/:id/contact-attempts — l'hôte (ou un admin) trace une tentative de
// joindre le cycliste en retard (P1-11, DECISIONS_JURIDIQUES § 2.3) : deux au moins avant de
// constater la non-présentation. Par email, la plateforme l'envoie elle-même ; un SMS ou un
// appel est déclaré par l'hôte. Possible dès l'heure de début, sur une réservation payée.
router.post(
  '/:id/contact-attempts',
  authenticate,
  validateBody(contactSchema),
  asyncHandler(async (req, res) => {
    const { channel, note } = req.body as z.infer<typeof contactSchema>;
    const reservation = await loadForHost(req.params.id, req.user!);
    if (reservation.passId) {
      throw new ApiError(409, "Une période de pass ne se clôt pas en non-présentation : le pass se résilie");
    }
    if (reservation.status !== 'confirmed' || !['paid', 'partially_refunded'].includes(reservation.paymentStatus)) {
      throw new ApiError(409, 'Seule une réservation payée et non commencée peut donner lieu à une non-présentation');
    }
    if (new Date() < reservation.startDate) {
      throw new ApiError(409, "Le créneau n'a pas commencé : le cycliste n'est pas encore en retard");
    }
    const already = await countContactAttempts(reservation.id, reservation.startDate);
    if (already >= MAX_CONTACT_ATTEMPTS) {
      throw new ApiError(409, `${MAX_CONTACT_ATTEMPTS} tentatives déjà tracées : constatez la non-présentation ou attendez le cycliste`);
    }
    if (channel === 'email') {
      const profile = reservation.cyclist?.profile;
      if (!profile?.email) throw new ApiError(409, 'Aucune adresse email connue pour ce cycliste');
      const graceEnd = new Date(reservation.startDate.getTime() + noShowGraceHours(reservation) * 3_600_000);
      await sendEmail({
        to: profile.email,
        subject: `Votre hôte vous attend — ${reservation.concierge.name}`,
        html: noShowContactEmailHtml({
          cyclistName: profile.fullName ?? '',
          conciergeName: reservation.concierge.name,
          start: fmtDate(reservation.startDate),
          graceEnd: fmtDate(graceEnd),
        }),
      });
    }
    const contact = await prisma.noShowContact.create({
      data: { reservationId: reservation.id, actorId: req.user!.id, channel, note: note || null },
    });
    await recordAudit({
      actorId: req.user!.id,
      action: 'reservation.contact_attempt',
      targetType: 'reservation',
      targetId: reservation.id,
      metadata: { channel, attempt: already + 1, by_admin: req.user!.role === 'admin' },
      ip: req.ip,
    });
    res.status(201).json({
      id: contact.id,
      channel: contact.channel,
      note: contact.note,
      created_at: contact.createdAt.toISOString(),
      attempts: already + 1,
      required: NO_SHOW_CONTACTS_REQUIRED,
    });
  }),
);

// Photo facultative du constat (Décision 2) : multipart, un seul fichier, 5 Mo, JPEG ou PNG.
// Gardée en mémoire puis ré-encodée (métadonnées retirées) avant d'être rangée en privé.
const evidenceUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: EVIDENCE_MAX_BYTES, files: 1, fields: 4 },
  fileFilter: (_req, file, cb) => {
    if (EVIDENCE_MIME.has(file.mimetype)) return cb(null, true);
    cb(new ApiError(400, 'Photo au format JPEG ou PNG attendue'));
  },
});

/** Lit une photo facultative (`photo`) ; une requête JSON passe telle quelle. */
const optionalPhoto: RequestHandler = (req, res, next) => {
  evidenceUpload.single('photo')(req, res, (err: unknown) => {
    if (err instanceof multer.MulterError) {
      const message =
        err.code === 'LIMIT_FILE_SIZE'
          ? `Photo trop volumineuse (${EVIDENCE_MAX_BYTES / (1024 * 1024)} Mo au plus)`
          : 'Une seule photo est acceptée';
      return next(new ApiError(400, message));
    }
    next(err);
  });
};

const noShowSchema = z.object({
  note: z.string().trim().min(3).max(500),
  // Multipart : les champs arrivent en texte.
  attestation: z.preprocess((v) => v === true || v === 'true', z.boolean()).optional(),
});

// POST /api/reservations/:id/no-show — l'hôte (ou un admin) constate que le cycliste ne
// s'est pas présenté. Possible seulement après le délai de grâce ; des frais plafonnés
// sont retenus, le solde est remboursé. La commission ne porte que sur les frais retenus.
// Photo facultative (Décision 2) : sans elle, les frais sont plafonnés à la première heure
// ou au premier jour ; avec elle et l'attestation, le barème complet s'applique.
router.post(
  '/:id/no-show',
  authenticate,
  optionalPhoto,
  validateBody(noShowSchema),
  asyncHandler(async (req, res) => {
    const { note, attestation } = req.body as z.infer<typeof noShowSchema>;
    const file = req.file;
    const reservation = await loadForHost(req.params.id, req.user!);
    if (file && attestation !== true) {
      throw new ApiError(
        400,
        "Attestez que la photo ne montre que l'emplacement : ni personne, ni plaque, ni vélo d'un tiers",
      );
    }
    if (reservation.passId) {
      throw new ApiError(409, "Une période de pass ne se clôt pas en non-présentation : le pass se résilie");
    }
    // `confirmed` = payée, vélo jamais déposé (un dépôt la passe `in_progress`).
    if (reservation.status !== 'confirmed' || !['paid', 'partially_refunded'].includes(reservation.paymentStatus)) {
      throw new ApiError(409, "Seule une réservation payée et non commencée peut être déclarée en non-présentation");
    }
    const now = new Date();
    const graceEnd = new Date(reservation.startDate.getTime() + noShowGraceHours(reservation) * 3_600_000);
    if (now < graceEnd) {
      throw new ApiError(409, `Non-présentation constatable à partir du ${fmtDate(graceEnd)} (délai de grâce)`);
    }
    // § 2.3 : deux tentatives de joindre le cycliste, tracées, avant tout constat.
    const attempts = await countContactAttempts(reservation.id, reservation.startDate);
    if (attempts < NO_SHOW_CONTACTS_REQUIRED) {
      throw new ApiError(
        409,
        `Tracez au moins ${NO_SHOW_CONTACTS_REQUIRED} tentatives de contact du cycliste avant de constater sa non-présentation (${attempts} pour l'instant)`,
      );
    }

    // Ré-encodage (EXIF, GPS retirés) et rangement privé avant l'argent : une photo refusée
    // n'emporte aucun remboursement ; un remboursement refusé efface la photo rangée.
    const photoKey = file
      ? await reencodeEvidence(file.buffer).then((clean) => putEvidence(clean.buffer, clean.mimetype))
      : null;

    // Frais et solde calculés sur la réservation relue sous verrou. Lot Q : la part en
    // pourcentage porte sur ce qui reste payé (après un geste ou un litige), comme la
    // pénalité de l'hôte (Lot I) — jamais sur le montant initial.
    const feeOf = (r: HostReservation) =>
      noShowFee(r, acquiredAmount(r), bookedRates(r), { photo: photoKey !== null });
    let updated;
    let refund: number;
    let fee: number;
    try {
      ({ updated, refund, fee } = await refundAndClose(
        reservation,
        (r) => round2(acquiredAmount(r) - feeOf(r)),
        (amount) => (amount > 0 ? 'Non-présentation — frais retenus, solde remboursé' : 'Non-présentation — frais retenus'),
        {
          cancelledBy: 'owner',
          cancellationReason: 'no_show',
          noShowAt: now,
          ...(photoKey ? { noShowPhotoKey: photoKey, noShowPhotoAt: now } : {}),
        },
      ));
    } catch (err) {
      if (photoKey) await deleteEvidence(photoKey).catch(() => undefined);
      throw err;
    }

    emitAvailabilityChanged(reservation.conciergeId);
    await recordAudit({
      actorId: req.user!.id,
      action: 'reservation.no_show',
      targetType: 'reservation',
      targetId: reservation.id,
      metadata: {
        note,
        fee,
        refund_amount: refund,
        with_photo: photoKey !== null,
        concierge_id: reservation.conciergeId,
        by_admin: req.user!.role === 'admin',
      },
      ip: req.ip,
    });
    await notifyCyclist(reservation, 'no_show', refund, { fee });
    res.json({ ...serializeReservation(updated), refund_amount: refund, cancellation_fee: fee });
  }),
);

// GET /api/reservations/:id/no-show-photo — la photo du constat, à l'hôte du site et aux
// admins seulement (jamais publique, jamais en cache), servie en flux depuis le stockage privé.
router.get(
  '/:id/no-show-photo',
  authenticate,
  asyncHandler(async (req, res) => {
    const reservation = await loadForHost(req.params.id, req.user!);
    const key = reservation.noShowPhotoKey;
    if (!key) throw new ApiError(404, 'Aucune photo pour ce constat');
    const stream = await openEvidence(key);
    res.set({
      'Content-Type': evidenceContentType(key),
      'Cache-Control': 'private, no-store',
      'Content-Disposition': 'inline; filename="constat-non-presentation"',
      'X-Content-Type-Options': 'nosniff',
    });
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  }),
);

export default router;
