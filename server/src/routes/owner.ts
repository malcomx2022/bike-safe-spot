import { Router } from 'express';
import { prisma } from '../prisma.js';
import { asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/authorize.js';

const router = Router();
router.use(authenticate, requireRole('owner', 'admin'));

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * GET /api/owner/stats?months=6 — KPI, séries et répartitions du propriétaire.
 *
 * Le sélecteur de période ne bornait que les deux courbes : les KPI, la
 * répartition par statut et le revenu par conciergerie portaient sur tout
 * l'historique. Un même écran affichait donc « Revenu net 6,80 € » au-dessus
 * d'une courbe qui n'en totalisait que 3,40.
 *
 * Distinction respectée ici : les **flux** (revenu, volume, réservations)
 * suivent la fenêtre choisie ; le **solde** dû au propriétaire n'a pas de
 * fenêtre — c'est ce qu'on lui doit aujourd'hui — et il est renvoyé à part.
 */
router.get(
  '/stats',
  asyncHandler(async (req, res) => {
    const months = Math.min(24, Math.max(1, Number(req.query.months) || 6));
    const ownerId = req.user!.id;
    const now = new Date();

    // Fenêtre : `months` mois calendaires UTC, du 1er du plus ancien à maintenant.
    const periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (months - 1), 1));
    const buckets = Array.from({ length: months }, (_, idx) => {
      const d = new Date(Date.UTC(periodStart.getUTCFullYear(), periodStart.getUTCMonth() + idx, 1));
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    });

    const concierges = await prisma.conciergeService.findMany({
      where: { ownerId },
      select: { id: true, name: true },
    });
    const conciergeIds = concierges.map((c) => c.id);
    const nameById = new Map(concierges.map((c) => [c.id, c.name]));

    const inPeriod = { gte: periodStart };

    const [
      commissionTotals,
      payoutAggregate,
      pendingBalance,
      reservationsByStatusRows,
      reservationCount,
      revenueSeries,
      reservationSeries,
      perConciergeRows,
      upcoming,
    ] = await Promise.all([
      // Flux de commissions sur la période, par statut.
      prisma.commission.groupBy({
        by: ['status'],
        where: { ownerId, createdAt: inPeriod },
        _sum: { ownerPayoutAmount: true, platformAmount: true },
      }),
      // Versé sur la période (lots effectivement payés).
      prisma.payout.aggregate({
        where: { ownerId, status: 'paid', processedAt: inPeriod },
        _sum: { amount: true },
      }),
      // Solde dû : hors période, c'est ce que le propriétaire attend aujourd'hui.
      // L'ancienne formule `max(0, net_earned - paid_out)` affichait 0 € dès
      // qu'un remboursement suivait un versement, alors que de l'argent restait dû.
      prisma.commission.aggregate({
        where: { ownerId, status: 'pending' },
        _sum: { ownerPayoutAmount: true },
      }),
      conciergeIds.length
        ? prisma.reservation.groupBy({
            by: ['status'],
            where: { conciergeId: { in: conciergeIds }, createdAt: inPeriod },
            _count: { _all: true },
          })
        : Promise.resolve([] as { status: string; _count: { _all: number } }[]),
      conciergeIds.length
        ? prisma.reservation.count({ where: { conciergeId: { in: conciergeIds }, createdAt: inPeriod } })
        : Promise.resolve(0),
      // Séries mensuelles agrégées en base : charger toutes les lignes pour les
      // additionner en mémoire ne passe pas l'échelle d'un propriétaire actif.
      prisma.$queryRaw<{ month: Date; revenue: number }[]>`
        SELECT date_trunc('month', created_at) AS month,
               SUM(owner_payout_amount)::float8 AS revenue
        FROM commissions
        WHERE owner_id = ${ownerId}::uuid
          AND status <> 'refunded'
          AND created_at >= ${periodStart}
        GROUP BY 1`,
      conciergeIds.length
        ? prisma.$queryRaw<{ month: Date; count: bigint }[]>`
            SELECT date_trunc('month', created_at) AS month, COUNT(*) AS count
            FROM reservations
            WHERE concierge_id = ANY(${conciergeIds}::uuid[])
              AND created_at >= ${periodStart}
            GROUP BY 1`
        : Promise.resolve([] as { month: Date; count: bigint }[]),
      // Revenu **net** par conciergerie : la carte affichait le montant brut
      // payé par les cyclistes, et écartait les réservations partiellement
      // remboursées (`payment_status = 'paid'` seulement) — une conciergerie
      // qui rapportait disparaissait du classement.
      prisma.$queryRaw<{ concierge_id: string; net: number; gross: number }[]>`
        SELECT r.concierge_id,
               SUM(c.owner_payout_amount)::float8 AS net,
               SUM(CASE WHEN c.overstay_reservation_id IS NULL THEN r.total_amount ELSE r.overstay_amount END)::float8 AS gross
        FROM commissions c
        JOIN reservations r ON r.id = COALESCE(c.reservation_id, c.overstay_reservation_id)
        WHERE c.owner_id = ${ownerId}::uuid
          AND c.status <> 'refunded'
          AND c.created_at >= ${periodStart}
        GROUP BY r.concierge_id`,
      conciergeIds.length
        ? prisma.reservation.findMany({
            where: {
              conciergeId: { in: conciergeIds },
              startDate: { gt: now },
              status: { in: ['pending', 'confirmed'] },
            },
            select: { conciergeId: true, startDate: true, status: true },
            orderBy: { startDate: 'asc' },
            take: 50,
          })
        : Promise.resolve([] as { conciergeId: string; startDate: Date; status: string }[]),
    ]);

    const monthKey = (date: Date) =>
      `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
    const revenueByMonth = new Map(revenueSeries.map((r) => [monthKey(r.month), Number(r.revenue)]));
    const countByMonth = new Map(reservationSeries.map((r) => [monthKey(r.month), Number(r.count)]));
    const monthly = buckets.map((m) => ({
      month: m,
      revenue: round2(revenueByMonth.get(m) ?? 0),
      reservations: countByMonth.get(m) ?? 0,
    }));

    const netByStatus: Record<string, number> = {};
    const platformByStatus: Record<string, number> = {};
    for (const row of commissionTotals) {
      netByStatus[row.status] = Number(row._sum.ownerPayoutAmount ?? 0);
      platformByStatus[row.status] = Number(row._sum.platformAmount ?? 0);
    }
    const activeStatuses = Object.keys(netByStatus).filter((s) => s !== 'refunded');
    const netEarned = round2(activeStatuses.reduce((sum, s) => sum + netByStatus[s], 0));
    const gmv = round2(
      activeStatuses.reduce((sum, s) => sum + netByStatus[s] + platformByStatus[s], 0),
    );

    const reservationsByStatus: Record<string, number> = {};
    for (const row of reservationsByStatusRows) reservationsByStatus[row.status] = row._count._all;

    const perConcierge = perConciergeRows
      .map((row) => ({
        concierge_id: row.concierge_id,
        name: nameById.get(row.concierge_id) ?? '',
        revenue: round2(Number(row.net)),
        gross: round2(Number(row.gross)),
      }))
      .sort((a, b) => b.revenue - a.revenue);

    res.json({
      months,
      /** Début de la fenêtre : toutes les valeurs de `totals` y sont bornées. */
      period_start: periodStart.toISOString(),
      monthly,
      reservations_by_status: reservationsByStatus,
      per_concierge: perConcierge,
      upcoming_count: upcoming.length,
      next_reservations: upcoming.slice(0, 5).map((r) => ({
        concierge_id: r.conciergeId,
        concierge_name: nameById.get(r.conciergeId) ?? '',
        start_date: r.startDate.toISOString(),
        status: r.status,
      })),
      totals: {
        concierges: concierges.length,
        reservations_total: reservationCount,
        gmv,
        net_earned: netEarned,
        paid_out: round2(Number(payoutAggregate._sum.amount ?? 0)),
        refunded: round2(netByStatus.refunded ?? 0),
        // Lot AI (F6) : compté dans `net_earned`, mais gelé par une contestation bancaire.
        on_hold: round2(netByStatus.on_hold ?? 0),
      },
      /** Sans fenêtre : ce qui est dû aujourd'hui, quelle que soit la période affichée. */
      balance: {
        pending_payout: round2(Number(pendingBalance._sum.ownerPayoutAmount ?? 0)),
      },
    });
  }),
);

export default router;
