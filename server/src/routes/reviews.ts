import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma.js';
import { ApiError, asyncHandler } from '../http.js';
import { authenticate, optionalAuth } from '../middleware/authenticate.js';
import { recordAudit } from '../audit.js';
import { validateBody } from '../middleware/validate.js';
import { serializePublicReview } from '../serializers.js';
import { assertSiteNotClosed } from '../sanctions.js';

const router = Router();

const reviewSchema = z.object({
  rating: z.number().int().min(1, 'Note minimum: 1').max(5, 'Note maximum: 5'),
  comment: z.string().max(1000, 'Commentaire trop long (max 1000 caractères)').optional().nullable(),
});

/**
 * Lot G (G5) : liste publique bornée — les avis les plus récents d'abord, `limit` ≤ 100
 * (50 par défaut), `offset` pour la suite. Le nombre total vient de `/reviews/stats`.
 */
export const REVIEWS_PAGE_DEFAULT = 50;
export const REVIEWS_PAGE_MAX = 100;
const intParam = (v: unknown, fallback: number, max: number) => {
  const n = typeof v === 'string' ? Number.parseInt(v, 10) : NaN;
  return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : fallback;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Lot AD (S5) : les avis d'un site ne sont servis que pour un site connu et ouvert — une fiche
 * fermée répond 410 sur toutes ses routes publiques (`assertSiteNotClosed`), avis compris.
 */
async function openSiteId(value: unknown): Promise<string> {
  if (typeof value !== 'string' || value === '') throw new ApiError(400, 'concierge_id requis');
  const site = UUID.test(value)
    ? await prisma.conciergeService.findUnique({ where: { id: value }, select: { id: true, deletedAt: true } })
    : null;
  if (!site) throw new ApiError(404, 'Conciergerie introuvable');
  assertSiteNotClosed(site);
  return site.id;
}

// GET /api/reviews?concierge_id=...&limit=&offset= — public : nom affiché et avis, jamais
// l'email ni les identifiants du cycliste (Lot N : `is_mine` pour le lecteur connecté).
router.get(
  '/',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const conciergeId = await openSiteId(req.query.concierge_id);
    const reviews = await prisma.review.findMany({
      where: { conciergeId },
      include: { cyclist: { include: { profile: true } } },
      orderBy: { createdAt: 'desc' },
      take: Math.max(1, intParam(req.query.limit, REVIEWS_PAGE_DEFAULT, REVIEWS_PAGE_MAX)),
      skip: intParam(req.query.offset, 0, Number.MAX_SAFE_INTEGER),
    });
    res.json(reviews.map((r) => serializePublicReview(r, req.user?.id)));
  }),
);

// GET /api/reviews/stats?concierge_id=... — { average, count }
router.get(
  '/stats',
  asyncHandler(async (req, res) => {
    const conciergeId = await openSiteId(req.query.concierge_id);
    const agg = await prisma.review.aggregate({
      where: { conciergeId },
      _avg: { rating: true },
      _count: true,
    });
    res.json({
      average: agg._avg.rating ? Math.round(agg._avg.rating * 10) / 10 : 0,
      count: agg._count,
    });
  }),
);

// GET /api/reviews/can-review/:reservationId — auth, boolean
router.get(
  '/can-review/:reservationId',
  authenticate,
  asyncHandler(async (req, res) => {
    const reservation = await prisma.reservation.findFirst({
      where: { id: req.params.reservationId, cyclistId: req.user!.id },
      include: { review: true },
    });
    const canReview = !!reservation && reservation.status === 'completed' && !reservation.review;
    res.json({ canReview });
  }),
);

// POST /api/reviews — cyclist creates a review for a completed reservation
router.post(
  '/',
  authenticate,
  validateBody(reviewSchema.extend({ reservation_id: z.string().uuid() })),
  asyncHandler(async (req, res) => {
    const { reservation_id, rating, comment } = req.body as z.infer<typeof reviewSchema> & { reservation_id: string };
    const reservation = await prisma.reservation.findFirst({
      where: { id: reservation_id, cyclistId: req.user!.id },
      include: { review: true, concierge: { select: { deletedAt: true } } },
    });
    if (!reservation) throw new ApiError(404, 'Réservation introuvable');
    if (reservation.status !== 'completed') {
      throw new ApiError(400, 'Vous pouvez uniquement noter les réservations terminées');
    }
    if (reservation.review) throw new ApiError(409, 'Vous avez déjà noté cette réservation');
    // Lot AD (S5) : un avis sur une fiche fermée ne serait jamais publié.
    assertSiteNotClosed(reservation.concierge);

    const review = await prisma.review.create({
      data: {
        reservationId: reservation.id,
        conciergeId: reservation.conciergeId,
        cyclistId: req.user!.id,
        rating,
        comment: comment ?? null,
      },
    });
    res.status(201).json(serializePublicReview(review, req.user!.id));
  }),
);

// PATCH /api/reviews/:id — cyclist own
router.patch(
  '/:id',
  authenticate,
  validateBody(reviewSchema),
  asyncHandler(async (req, res) => {
    const existing = await prisma.review.findUnique({ where: { id: req.params.id } });
    if (!existing) throw new ApiError(404, 'Avis introuvable');
    if (existing.cyclistId !== req.user!.id) throw new ApiError(403, 'Accès refusé');
    const review = await prisma.review.update({
      where: { id: req.params.id },
      data: { rating: req.body.rating, comment: req.body.comment ?? null },
    });
    res.json(serializePublicReview(review, req.user!.id));
  }),
);

// DELETE /api/reviews/:id — cyclist own or admin
router.delete(
  '/:id',
  authenticate,
  asyncHandler(async (req, res) => {
    const existing = await prisma.review.findUnique({ where: { id: req.params.id } });
    if (!existing) throw new ApiError(404, 'Avis introuvable');
    if (existing.cyclistId !== req.user!.id && req.user!.role !== 'admin') {
      throw new ApiError(403, 'Accès refusé');
    }
    await prisma.review.delete({ where: { id: req.params.id } });
    // Lot N : retirer l'avis d'autrui est une modération : tracée (le texte n'est pas recopié).
    if (existing.cyclistId !== req.user!.id) {
      await recordAudit({
        actorId: req.user!.id,
        action: 'review.delete',
        targetType: 'review',
        targetId: existing.id,
        metadata: { concierge_id: existing.conciergeId, rating: existing.rating },
        ip: req.ip,
      });
    }
    res.status(204).end();
  }),
);

export default router;
