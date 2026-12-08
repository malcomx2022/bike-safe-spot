import { Router } from 'express';
import { prisma } from '../prisma.js';
import { salesOfSites } from '../settlement.js';
import { ApiError, asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireOrgRole } from '../middleware/orgRole.js';
import { serializeOrganizationForMember } from '../serializers.js';

/**
 * Console opérateur (lot C1) : vue consolidée des sites d'une organisation `operator`.
 * Tout passe par `requireOrgRole` (appartenance lue en base, non-membre ⇒ 404) et chaque
 * indicateur est calculé en une requête pour l'ensemble des sites — aucune requête par
 * site (pas de N+1).
 */
const router = Router();

const round2 = (n: number) => Math.round(n * 100) / 100;
const REVENUE_DAYS = 30;
/** Une place est occupée par une réservation réglée en cours (confirmée ou déposée). */
const OCCUPYING = ['confirmed', 'in_progress'];

/** Une console d'opérateur n'a de sens que pour une organisation de type `operator`. */
function assertOperator(org: { type: string }) {
  if (org.type !== 'operator') throw new ApiError(404, 'Organisation introuvable');
}

/**
 * Indicateurs par site pour une liste de sites. Revenu net = part hôte des commissions des
 * 30 derniers jours, remboursements exclus (même règle qu'`owner.ts`).
 * ponytail: le revenu charge les commissions de la fenêtre pour les sites de la page ; une
 * vue SQL agrégée par site s'impose au-delà de quelques milliers par mois.
 */
async function siteMetrics(siteIds: string[]) {
  const now = new Date();
  const since = new Date(now.getTime() - REVENUE_DAYS * 86_400_000);
  const [occupied, passes, disputes, commissions] = await Promise.all([
    prisma.reservation.groupBy({
      by: ['conciergeId'],
      where: { conciergeId: { in: siteIds }, status: { in: OCCUPYING }, startDate: { lte: now }, endDate: { gt: now } },
      _count: { _all: true },
    }),
    prisma.pass.groupBy({
      by: ['conciergeId'],
      where: { conciergeId: { in: siteIds }, status: 'active' },
      _count: { _all: true },
    }),
    prisma.dispute.findMany({
      where: { status: 'open', reservation: { conciergeId: { in: siteIds } } },
      select: { reservation: { select: { conciergeId: true } } },
    }),
    prisma.commission.findMany({
      where: { status: { not: 'refunded' }, createdAt: { gte: since }, ...salesOfSites({ in: siteIds }) },
      select: {
        ownerPayoutAmount: true,
        reservation: { select: { conciergeId: true } },
        overstayReservation: { select: { conciergeId: true } },
      },
    }),
  ]);
  return {
    occupied: (id: string) => occupied.find((r) => r.conciergeId === id)?._count._all ?? 0,
    passes: (id: string) => passes.find((r) => r.conciergeId === id)?._count._all ?? 0,
    disputes: (id: string) => disputes.filter((d) => d.reservation.conciergeId === id).length,
    revenue: (id: string) =>
      round2(
        commissions
          .filter((c) => (c.reservation ?? c.overstayReservation)?.conciergeId === id)
          .reduce((sum, c) => sum + Number(c.ownerPayoutAmount), 0),
      ),
  };
}

// GET /api/operator/:id/overview — indicateurs consolidés de l'organisation.
router.get(
  '/:id/overview',
  authenticate,
  requireOrgRole(),
  asyncHandler(async (_req, res) => {
    const { org, role } = res.locals.membership;
    assertOperator(org);
    const sites = await prisma.conciergeService.findMany({
      where: { orgId: org.id },
      select: { id: true, capacity: true },
    });
    const siteIds = sites.map((s) => s.id);
    const now = new Date();
    const since = new Date(now.getTime() - REVENUE_DAYS * 86_400_000);
    const inSites = { reservation: { conciergeId: { in: siteIds } } };

    const [occupied, activePasses, openDisputes, revenue, due] = await Promise.all([
      prisma.reservation.count({
        where: { conciergeId: { in: siteIds }, status: { in: OCCUPYING }, startDate: { lte: now }, endDate: { gt: now } },
      }),
      prisma.pass.count({ where: { conciergeId: { in: siteIds }, status: 'active' } }),
      prisma.dispute.count({ where: { status: 'open', ...inSites } }),
      prisma.commission.aggregate({
        where: { status: { not: 'refunded' }, createdAt: { gte: since }, ...salesOfSites({ in: siteIds }) },
        _sum: { ownerPayoutAmount: true, platformAmount: true },
      }),
      // Prochains versements : ce qui reste dû aux hôtes des sites (pas encore viré).
      prisma.commission.aggregate({ where: { status: 'pending', ...salesOfSites({ in: siteIds }) }, _sum: { ownerPayoutAmount: true } }),
    ]);
    const net = Number(revenue._sum.ownerPayoutAmount ?? 0);

    res.json({
      organization: serializeOrganizationForMember(org, role),
      site_count: sites.length,
      capacity: sites.reduce((sum, s) => sum + s.capacity, 0),
      occupied,
      active_passes: activePasses,
      open_disputes: openDisputes,
      revenue_days: REVENUE_DAYS,
      revenue_net: round2(net),
      revenue_gross: round2(net + Number(revenue._sum.platformAmount ?? 0)),
      payout_due: round2(Number(due._sum.ownerPayoutAmount ?? 0)),
    });
  }),
);

// GET /api/operator/:id/sites?limit=&offset= — sites paginés avec leurs indicateurs.
router.get(
  '/:id/sites',
  authenticate,
  requireOrgRole(),
  asyncHandler(async (req, res) => {
    const { org } = res.locals.membership;
    assertOperator(org);
    const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 100);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const where = { orgId: org.id };
    const [total, sites] = await Promise.all([
      prisma.conciergeService.count({ where }),
      prisma.conciergeService.findMany({
        where,
        orderBy: { name: 'asc' },
        take: limit,
        skip: offset,
        select: { id: true, name: true, address: true, city: true, capacity: true, isActive: true, approvalStatus: true },
      }),
    ]);
    const m = await siteMetrics(sites.map((s) => s.id));

    res.json({
      total,
      limit,
      offset,
      sites: sites.map((s) => ({
        id: s.id,
        name: s.name,
        address: s.address,
        city: s.city,
        capacity: s.capacity,
        is_active: s.isActive,
        approval_status: s.approvalStatus,
        occupied: m.occupied(s.id),
        active_passes: m.passes(s.id),
        revenue_net: m.revenue(s.id),
      })),
    });
  }),
);

// GET /api/operator/:id/sites/:siteId — fiche d'un site de l'organisation.
router.get(
  '/:id/sites/:siteId',
  authenticate,
  requireOrgRole(),
  asyncHandler(async (req, res) => {
    const { org, role } = res.locals.membership;
    assertOperator(org);
    const site = await prisma.conciergeService.findUnique({ where: { id: req.params.siteId } });
    // Un site hors de l'organisation est introuvable, même s'il existe (pas d'IDOR).
    if (!site || site.orgId !== org.id) throw new ApiError(404, 'Site introuvable');

    const now = new Date();
    const [m, upcoming, team] = await Promise.all([
      siteMetrics([site.id]),
      prisma.reservation.count({ where: { conciergeId: site.id, status: 'confirmed', startDate: { gt: now } } }),
      // L'équipe (avec emails) reste réservée à ceux qui la gèrent, comme /organizations/:id/members.
      ['owner', 'manager'].includes(role)
        ? prisma.organizationMember.findMany({
            where: { orgId: org.id },
            include: { user: { include: { profile: true } } },
            orderBy: { createdAt: 'asc' },
          })
        : Promise.resolve(null),
    ]);

    res.json({
      id: site.id,
      name: site.name,
      address: site.address,
      city: site.city,
      postal_code: site.postalCode,
      capacity: site.capacity,
      is_active: site.isActive,
      approval_status: site.approvalStatus,
      rates: {
        hourly: Number(site.hourlyRate),
        daily: Number(site.dailyRate),
        weekly: site.weeklyRate === null ? null : Number(site.weeklyRate),
        monthly: site.monthlyRate === null ? null : Number(site.monthlyRate),
      },
      cancellation: { cutoff_hours: site.cancellationCutoffHours, fee_rate: Number(site.cancellationFeeRate) },
      occupied: m.occupied(site.id),
      active_passes: m.passes(site.id),
      open_disputes: m.disputes(site.id),
      upcoming_reservations: upcoming,
      revenue_days: REVENUE_DAYS,
      revenue_net: m.revenue(site.id),
      team:
        team?.map((t) => ({
          user_id: t.userId,
          full_name: t.user.profile?.fullName ?? null,
          email: t.user.profile?.email ?? t.user.email,
          role: t.role,
        })) ?? null,
    });
  }),
);

export default router;
