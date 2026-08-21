import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma.js';
import { ApiError, asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/authorize.js';
import { validateBody } from '../middleware/validate.js';
import { serializeCommission, serializeCommissionSettings } from '../serializers.js';
import { toCsv } from '../csv.js';
import { recordAudit } from '../audit.js';

const router = Router();

// GET /api/commissions?scope=owner|admin
router.get(
  '/',
  authenticate,
  asyncHandler(async (req, res) => {
    const scope = typeof req.query.scope === 'string' ? req.query.scope : 'owner';
    let where = {};
    if (scope === 'admin') {
      if (req.user!.role !== 'admin') throw new ApiError(403, 'Accès refusé');
    } else {
      where = { ownerId: req.user!.id };
    }
    const commissions = await prisma.commission.findMany({
      where,
      include: {
        reservation: { include: { concierge: true } },
        // La console admin identifie chaque ligne par son propriétaire ; sans cette
        // jointure elle faisait un `GET /profiles/:id` par commission.
        ...(scope === 'admin' ? { owner: { include: { profile: true } }, payout: true } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });
    res.json(commissions.map(serializeCommission));
  }),
);

/**
 * GET /api/commissions/mine — les commissions du compte appelant, bornées et
 * totalisées en base.
 *
 * `/commissions?scope=owner` renvoie un tableau non borné et sans le lot de
 * reversement ; l'écran propriétaire totalisait donc côté client, remboursements
 * compris, et affichait un revenu que `/owner/stats` contredisait. Les totaux
 * sont calculés ici, avec la même règle qu'`owner.ts` : une commission
 * remboursée n'est pas une recette.
 *
 * Les totaux suivent la période mais ignorent le filtre de statut : ils servent
 * d'onglets, et un onglet qui se vide lui-même n'aide personne.
 */
router.get(
  '/mine',
  authenticate,
  asyncHandler(async (req, res) => {
    const ownerId = req.user!.id;
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const conciergeId = typeof req.query.concierge_id === 'string' ? req.query.concierge_id : undefined;
    const from = typeof req.query.from === 'string' ? new Date(req.query.from) : undefined;
    const to = typeof req.query.to === 'string' ? new Date(req.query.to) : undefined;
    const limit = Math.min(Number(req.query.limit) || 20, 100);
    const offset = Math.max(Number(req.query.offset) || 0, 0);

    const period = from || to
      ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
      : {};
    // Le classement par conciergerie de l'écran Statistiques renvoie ici : sans
    // ce filtre, le clic n'avait nulle part où mener.
    const scope = conciergeId ? { reservation: { is: { conciergeId } } } : {};
    const where = { ownerId, ...period, ...scope, ...(status ? { status } : {}) };

    const [total, commissions, grouped] = await Promise.all([
      prisma.commission.count({ where }),
      prisma.commission.findMany({
        where,
        include: {
          reservation: { include: { concierge: true } },
          // Sans cette jointure, une commission « payée » ne disait pas dans quel
          // lot elle avait été versée : la référence est pourtant la seule que le
          // propriétaire retrouve sur son relevé bancaire.
          payout: true,
        },
        orderBy: { createdAt: 'desc' },
        take: limit,
        skip: offset,
      }),
      prisma.commission.groupBy({
        by: ['status'],
        where: { ownerId, ...period, ...scope },
        _sum: { ownerPayoutAmount: true },
        _count: { _all: true },
      }),
    ]);

    const round2 = (n: number) => Math.round(n * 100) / 100;
    const byStatus: Record<string, number> = {};
    const counts: Record<string, number> = {};
    for (const row of grouped) {
      byStatus[row.status] = round2(Number(row._sum.ownerPayoutAmount ?? 0));
      counts[row.status] = row._count._all;
    }
    const earned = round2(
      Object.entries(byStatus)
        .filter(([s]) => s !== 'refunded')
        .reduce((sum, [, amount]) => sum + amount, 0),
    );

    res.json({
      commissions: commissions.map(serializeCommission),
      total,
      limit,
      offset,
      totals: {
        earned,
        pending: byStatus.pending ?? 0,
        paid: byStatus.paid ?? 0,
        refunded: byStatus.refunded ?? 0,
      },
      counts: {
        all: Object.values(counts).reduce((a, b) => a + b, 0),
        pending: counts.pending ?? 0,
        paid: counts.paid ?? 0,
        refunded: counts.refunded ?? 0,
      },
    });
  }),
);

// GET /api/commissions/export.csv?scope=owner|admin&status= — accounting ledger export
router.get(
  '/export.csv',
  authenticate,
  asyncHandler(async (req, res) => {
    const scope = typeof req.query.scope === 'string' ? req.query.scope : 'owner';
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const from = typeof req.query.from === 'string' ? new Date(req.query.from) : undefined;
    const to = typeof req.query.to === 'string' ? new Date(req.query.to) : undefined;
    const where: Record<string, unknown> = {};
    if (scope === 'admin') {
      if (req.user!.role !== 'admin') throw new ApiError(403, 'Accès refusé');
    } else {
      where.ownerId = req.user!.id;
    }
    if (status) where.status = status;
    const conciergeId = typeof req.query.concierge_id === 'string' ? req.query.concierge_id : undefined;
    if (conciergeId) where.reservation = { is: { conciergeId } };
    // L'export doit reprendre les filtres affichés : sans la période, un
    // propriétaire qui exporte « août » recevait tout son historique.
    if (from || to) {
      where.createdAt = { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) };
    }

    const commissions = await prisma.commission.findMany({
      where,
      include: { reservation: { include: { concierge: true } }, owner: { include: { profile: true } }, payout: true },
      orderBy: { createdAt: 'desc' },
    });

    const csv = toCsv(commissions, [
      { key: 'reservation_id', header: 'Réservation', value: (c) => c.reservationId },
      { key: 'concierge', header: 'Conciergerie', value: (c) => c.reservation?.concierge?.name ?? '' },
      { key: 'owner_email', header: 'Propriétaire (email)', value: (c) => c.owner?.profile?.email ?? '' },
      { key: 'gross', header: 'Montant réservation', value: (c) => Number(c.reservation?.totalAmount ?? 0).toFixed(2) },
      { key: 'commission', header: 'Commission', value: (c) => Number(c.commissionAmount).toFixed(2) },
      { key: 'net', header: 'Net propriétaire', value: (c) => Number(c.ownerPayoutAmount).toFixed(2) },
      { key: 'rate', header: 'Taux', value: (c) => Number(c.commissionRate) },
      { key: 'fixed_fee', header: 'Frais fixe', value: (c) => Number(c.fixedFee).toFixed(2) },
      { key: 'status', header: 'Statut', value: (c) => c.status },
      { key: 'payout_ref', header: 'Lot de reversement', value: (c) => c.payout?.reference ?? '' },
      { key: 'created_at', header: 'Créée le', value: (c) => c.createdAt.toISOString() },
      { key: 'paid_at', header: 'Payée le', value: (c) => (c.paidAt ? c.paidAt.toISOString() : '') },
    ]);

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="commissions.csv"');
    res.send(csv);
  }),
);

/**
 * Marquage comptable manuel : il ne déclenche AUCUN virement — le versement réel
 * passe par les lots (`/api/payouts`), qui transfèrent via Stripe Connect et
 * écrivent au grand-livre.
 *
 * Une commission rattachée à un lot vivant est donc intouchable ici : la marquer
 * payée la rendait « périmée » pour `processPayout`, qui faisait alors échouer le
 * lot entier — les commissions des autres réservations comprises.
 */
const LIVE_PAYOUT_STATUSES = ['pending', 'processing', 'paid'];

async function assertNotBatched(commissionIds: string[]) {
  const batched = await prisma.commission.findMany({
    where: {
      id: { in: commissionIds },
      payout: { is: { status: { in: LIVE_PAYOUT_STATUSES } } },
    },
    select: { payout: { select: { reference: true } } },
  });
  if (batched.length > 0) {
    const refs = [...new Set(batched.map((c) => c.payout?.reference).filter(Boolean))];
    throw new ApiError(
      400,
      `Cette commission appartient au lot de reversement ${refs.join(', ')} : versez ou annulez le lot plutôt que de la marquer payée`,
    );
  }
}

// POST /api/commissions/:id/pay — admin marks a single commission as paid
router.post(
  '/:id/pay',
  authenticate,
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const existing = await prisma.commission.findUnique({ where: { id: req.params.id } });
    if (!existing) throw new ApiError(404, 'Commission introuvable');
    if (existing.status === 'refunded') {
      throw new ApiError(400, 'Une commission remboursée ne peut pas être payée');
    }
    await assertNotBatched([existing.id]);

    const commission = await prisma.commission.update({
      where: { id: req.params.id },
      data: { status: 'paid', paidAt: new Date() },
    });
    // Un mouvement d'argent déclaré sans trace : les actions sur les lots sont
    // toutes auditées, celle-ci ne l'était pas.
    await recordAudit({
      actorId: req.user!.id,
      action: 'commission.mark_paid',
      targetType: 'commission',
      targetId: commission.id,
      metadata: {
        owner_id: existing.ownerId,
        reservation_id: existing.reservationId,
        owner_payout_amount: Number(existing.ownerPayoutAmount),
      },
      ip: req.ip,
    });
    res.json(serializeCommission(commission));
  }),
);

// POST /api/commissions/pay — admin marks several commissions as paid (grouped payout)
router.post(
  '/pay',
  authenticate,
  requireRole('admin'),
  validateBody(z.object({ ids: z.array(z.string().uuid()).min(1) })),
  asyncHandler(async (req, res) => {
    await assertNotBatched(req.body.ids);

    const result = await prisma.commission.updateMany({
      where: { id: { in: req.body.ids }, status: 'pending' },
      data: { status: 'paid', paidAt: new Date() },
    });
    await recordAudit({
      actorId: req.user!.id,
      action: 'commission.mark_paid',
      targetType: 'commission',
      targetId: null,
      metadata: { commission_ids: req.body.ids, updated: result.count },
      ip: req.ip,
    });
    res.json({ updated: result.count });
  }),
);

export default router;
