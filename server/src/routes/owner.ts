import { Router } from 'express';
import { prisma } from '../prisma.js';
import { asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/authorize.js';

const router = Router();
router.use(authenticate, requireRole('owner', 'admin'));

// GET /api/owner/stats?months=6 — time-series KPIs + breakdowns for the owner dashboard,
// scoped to the signed-in owner's own concierges.
router.get(
  '/stats',
  asyncHandler(async (req, res) => {
    const round2 = (n: number) => Math.round(n * 100) / 100;
    const months = Math.min(24, Math.max(1, Number(req.query.months) || 6));
    const ownerId = req.user!.id;
    const now = new Date();

    // Last `months` UTC month buckets (oldest first).
    const buckets = Array.from({ length: months }, (_, idx) => {
      const i = months - 1 - idx;
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    });
    const monthKey = (date: Date) =>
      `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;

    const concierges = await prisma.conciergeService.findMany({
      where: { ownerId },
      select: { id: true, name: true },
    });
    const conciergeIds = concierges.map((c) => c.id);
    const nameById = new Map(concierges.map((c) => [c.id, c.name]));

    const [commissions, payouts, reservations] = await Promise.all([
      prisma.commission.findMany({
        where: { ownerId },
        select: { ownerPayoutAmount: true, platformAmount: true, status: true, createdAt: true },
      }),
      prisma.payout.findMany({
        where: { ownerId, status: 'paid' },
        select: { amount: true, processedAt: true },
      }),
      prisma.reservation.findMany({
        where: { conciergeId: { in: conciergeIds } },
        select: {
          status: true,
          paymentStatus: true,
          createdAt: true,
          startDate: true,
          conciergeId: true,
          totalAmount: true,
        },
      }),
    ]);

    // Monthly series: net owner revenue (from commissions) + reservation count.
    const series = new Map(buckets.map((m) => [m, { month: m, revenue: 0, reservations: 0 }]));
    for (const c of commissions) {
      if (c.status === 'refunded') continue;
      const b = series.get(monthKey(c.createdAt));
      if (b) b.revenue += Number(c.ownerPayoutAmount);
    }
    for (const r of reservations) {
      const b = series.get(monthKey(r.createdAt));
      if (b) b.reservations += 1;
    }
    const monthly = buckets.map((m) => {
      const b = series.get(m)!;
      return { month: m, revenue: round2(b.revenue), reservations: b.reservations };
    });

    // Breakdown by status.
    const reservationsByStatus: Record<string, number> = {};
    for (const r of reservations) {
      reservationsByStatus[r.status] = (reservationsByStatus[r.status] ?? 0) + 1;
    }

    // Gross revenue per concierge (paid reservations' total amount).
    const paidByConcierge = new Map<string, number>();
    for (const r of reservations) {
      if (r.paymentStatus !== 'paid') continue;
      paidByConcierge.set(r.conciergeId, (paidByConcierge.get(r.conciergeId) ?? 0) + Number(r.totalAmount));
    }
    const perConcierge = [...paidByConcierge.entries()]
      .map(([id, revenue]) => ({ concierge_id: id, name: nameById.get(id) ?? '', revenue: round2(revenue) }))
      .sort((a, b) => b.revenue - a.revenue);

    // Upcoming reservations (not started yet, still active).
    const upcoming = reservations
      .filter((r) => r.startDate > now && (r.status === 'pending' || r.status === 'confirmed'))
      .sort((a, b) => a.startDate.getTime() - b.startDate.getTime());

    const active = commissions.filter((c) => c.status !== 'refunded');
    const netEarned = round2(active.reduce((s, c) => s + Number(c.ownerPayoutAmount), 0));
    const paidOut = round2(payouts.reduce((s, p) => s + Number(p.amount), 0));

    res.json({
      months,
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
        reservations_total: reservations.length,
        gmv: round2(active.reduce((s, c) => s + Number(c.platformAmount) + Number(c.ownerPayoutAmount), 0)),
        net_earned: netEarned,
        paid_out: paidOut,
        pending_payout: round2(Math.max(0, netEarned - paidOut)),
      },
    });
  }),
);

export default router;
