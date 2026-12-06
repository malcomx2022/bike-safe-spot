import { Router, type Request } from 'express';
import { prisma } from '../prisma.js';
import { saleInclude, saleOf, salesOfSites } from '../settlement.js';
import { ApiError, asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/authorize.js';
import { serializeCommission } from '../serializers.js';
import { toCsv } from '../csv.js';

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
        ...saleInclude,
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
/**
 * Une page de commissions, filtrée (statut, période, site), avec les totaux et compteurs par
 * statut calculés en base sur tout le périmètre — jamais sur la seule page affichée.
 * `ownerId` nul : toutes les commissions (console admin).
 */
async function commissionsPage(req: Request, ownerId: string | null) {
  const status = typeof req.query.status === 'string' ? req.query.status : undefined;
  const conciergeId = typeof req.query.concierge_id === 'string' ? req.query.concierge_id : undefined;
  const from = typeof req.query.from === 'string' ? new Date(req.query.from) : undefined;
  const to = typeof req.query.to === 'string' ? new Date(req.query.to) : undefined;
  const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 100);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  const admin = ownerId === null;

  const period = from || to
    ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
    : {};
  // Le classement par conciergerie de l'écran Statistiques renvoie ici : sans
  // ce filtre, le clic n'avait nulle part où mener.
  const scope = conciergeId ? salesOfSites(conciergeId) : {};
  const base = { ...(ownerId ? { ownerId } : {}), ...period, ...scope };
  const where = { ...base, ...(status ? { status } : {}) };

  const [total, commissions, grouped] = await Promise.all([
    prisma.commission.count({ where }),
    prisma.commission.findMany({
      where,
      include: {
        ...saleInclude,
        // Sans cette jointure, une commission « payée » ne disait pas dans quel
        // lot elle avait été versée : la référence est pourtant la seule que le
        // propriétaire retrouve sur son relevé bancaire.
        payout: true,
        // La console admin identifie chaque ligne par son propriétaire.
        ...(admin ? { owner: { include: { profile: true } } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
      skip: offset,
    }),
    prisma.commission.groupBy({
      by: ['status'],
      where: base,
      _sum: { ownerPayoutAmount: true, platformAmount: true },
      _count: { _all: true },
    }),
  ]);

  const round2 = (n: number) => Math.round(n * 100) / 100;
  const byStatus: Record<string, number> = {};
  const platformByStatus: Record<string, number> = {};
  const counts: Record<string, number> = {};
  for (const row of grouped) {
    byStatus[row.status] = round2(Number(row._sum.ownerPayoutAmount ?? 0));
    platformByStatus[row.status] = round2(Number(row._sum.platformAmount ?? 0));
    counts[row.status] = row._count._all;
  }
  // Une commission remboursée n'est pas une recette (même règle qu'`owner.ts` et /admin/stats).
  const notRefunded = (m: Record<string, number>) =>
    round2(Object.entries(m).filter(([st]) => st !== 'refunded').reduce((sum, [, amount]) => sum + amount, 0));

  return {
    commissions: commissions.map(serializeCommission),
    total,
    limit,
    offset,
    totals: {
      earned: notRefunded(byStatus),
      pending: byStatus.pending ?? 0,
      paid: byStatus.paid ?? 0,
      refunded: byStatus.refunded ?? 0,
      ...(admin ? { platform_revenue: notRefunded(platformByStatus) } : {}),
    },
    counts: {
      all: Object.values(counts).reduce((a, b) => a + b, 0),
      pending: counts.pending ?? 0,
      paid: counts.paid ?? 0,
      refunded: counts.refunded ?? 0,
    },
  };
}

router.get(
  '/mine',
  authenticate,
  asyncHandler(async (req, res) => {
    res.json(await commissionsPage(req, req.user!.id));
  }),
);

// GET /api/commissions/admin — lot C : toutes les commissions, paginées (`limit` ≤ 100,
// `offset`), filtrables par statut et période, avec totaux (dû, versé, revenus plateforme)
// et compteurs par statut calculés en base. Remplace le tableau non borné que chargeaient
// les pages Commissions et Reversements de l'admin.
router.get(
  '/admin',
  authenticate,
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    res.json(await commissionsPage(req, null));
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
    if (conciergeId) Object.assign(where, salesOfSites(conciergeId));
    // L'export doit reprendre les filtres affichés : sans la période, un
    // propriétaire qui exporte « août » recevait tout son historique.
    if (from || to) {
      where.createdAt = { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) };
    }

    const commissions = await prisma.commission.findMany({
      where,
      include: { ...saleInclude, owner: { include: { profile: true } }, payout: true },
      orderBy: { createdAt: 'desc' },
    });

    const csv = toCsv(commissions, [
      { key: 'reservation_id', header: 'Réservation', value: (c) => c.reservationId ?? c.overstayReservationId ?? '' },
      { key: 'kind', header: 'Nature', value: (c) => (saleOf(c).overstay ? 'Dépassement' : 'Réservation') },
      { key: 'concierge', header: 'Conciergerie', value: (c) => saleOf(c).reservation?.concierge?.name ?? '' },
      { key: 'owner_email', header: 'Propriétaire (email)', value: (c) => c.owner?.profile?.email ?? '' },
      { key: 'gross', header: 'Montant réservation', value: (c) => saleOf(c).gross.toFixed(2) },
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

export default router;
