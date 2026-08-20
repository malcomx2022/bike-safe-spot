import { Router } from 'express';
import { z } from 'zod';
import type { Role } from '@prisma/client';
import { prisma } from '../prisma.js';
import { ApiError, asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/authorize.js';
import { validateBody } from '../middleware/validate.js';
import { primaryRole } from '../auth/roles.js';
import { serializeProfile, serializeLedgerEntry, serializeAuditLog } from '../serializers.js';
import { summarizeLedger } from '../ledger.js';
import { recordAudit } from '../audit.js';
import { revokeAllForUser } from '../auth/refreshTokens.js';
import { sendDueReminders } from '../reminders.js';
import { toCsv } from '../csv.js';

const router = Router();

router.use(authenticate, requireRole('admin'));

// GET /api/admin/stats — dashboard aggregates
//
// Les définitions monétaires sont celles de /admin/reports, pour que les deux
// écrans admin ne puissent pas afficher deux chiffres pour la même métrique :
//   revenue    = GMV, dérivé des commissions (part plateforme + part owner)
//   commission = recette plateforme, commissions remboursées exclues
// Tout est agrégé en base : ces compteurs ne doivent jamais charger de lignes.
router.get(
  '/stats',
  asyncHandler(async (_req, res) => {
    const [
      users,
      concierges,
      pendingConcierges,
      reservationsCount,
      gmvAgg,
      activeCommissionAgg,
      openDisputes,
      pendingPayouts,
    ] = await Promise.all([
      prisma.user.count(),
      prisma.conciergeService.count(),
      prisma.conciergeService.count({ where: { approvalStatus: 'pending' } }),
      prisma.reservation.count(),
      prisma.commission.aggregate({ _sum: { platformAmount: true, ownerPayoutAmount: true } }),
      prisma.commission.aggregate({
        where: { status: { not: 'refunded' } },
        _sum: { platformAmount: true },
      }),
      prisma.dispute.count({ where: { status: 'open' } }),
      prisma.payout.count({ where: { status: { in: ['pending', 'failed'] } } }),
    ]);

    const round2 = (n: number) => Math.round(n * 100) / 100;
    const gmv =
      Number(gmvAgg._sum.platformAmount ?? 0) + Number(gmvAgg._sum.ownerPayoutAmount ?? 0);

    res.json({
      users,
      concierges,
      pending: pendingConcierges,
      reservations: reservationsCount,
      revenue: round2(gmv),
      commission: round2(Number(activeCommissionAgg._sum.platformAmount ?? 0)),
      open_disputes: openDisputes,
      pending_payouts: pendingPayouts,
    });
  }),
);

// GET /api/admin/reports?months=6 — time-series KPIs + breakdowns for the dashboard
router.get(
  '/reports',
  asyncHandler(async (req, res) => {
    const round2 = (n: number) => Math.round(n * 100) / 100;
    const months = Math.min(24, Math.max(1, Number(req.query.months) || 6));

    // Build the last `months` UTC month buckets (oldest first).
    const now = new Date();
    const buckets = Array.from({ length: months }, (_, idx) => {
      const i = months - 1 - idx;
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    });
    const monthKey = (date: Date) =>
      `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;

    const [commissions, payouts, reservations, concierges, disputes] = await Promise.all([
      prisma.commission.findMany({
        select: { platformAmount: true, ownerPayoutAmount: true, status: true, createdAt: true },
      }),
      prisma.payout.findMany({ where: { status: 'paid' }, select: { amount: true, processedAt: true } }),
      prisma.reservation.findMany({
        select: { status: true, paymentStatus: true, createdAt: true, conciergeId: true, totalAmount: true },
      }),
      prisma.conciergeService.findMany({ select: { id: true, name: true } }),
      prisma.dispute.findMany({ select: { status: true } }),
    ]);

    // Monthly series (revenue/commission from commissions, payouts from disbursements).
    const series = new Map(
      buckets.map((m) => [m, { month: m, gmv: 0, commission: 0, payouts: 0, reservations: 0 }]),
    );
    for (const c of commissions) {
      const b = series.get(monthKey(c.createdAt));
      if (!b) continue;
      const platform = Number(c.platformAmount);
      b.gmv += platform + Number(c.ownerPayoutAmount);
      if (c.status !== 'refunded') b.commission += platform;
    }
    for (const p of payouts) {
      if (!p.processedAt) continue;
      const b = series.get(monthKey(p.processedAt));
      if (b) b.payouts += Number(p.amount);
    }
    for (const r of reservations) {
      const b = series.get(monthKey(r.createdAt));
      if (b) b.reservations += 1;
    }
    const monthly = buckets.map((m) => {
      const b = series.get(m)!;
      return { month: m, gmv: round2(b.gmv), commission: round2(b.commission), payouts: round2(b.payouts), reservations: b.reservations };
    });

    // Breakdowns.
    const reservationsByStatus: Record<string, number> = {};
    for (const r of reservations) reservationsByStatus[r.status] = (reservationsByStatus[r.status] ?? 0) + 1;
    const disputesByStatus: Record<string, number> = {};
    for (const d of disputes) disputesByStatus[d.status] = (disputesByStatus[d.status] ?? 0) + 1;

    const nameById = new Map(concierges.map((c) => [c.id, c.name]));
    const revByConcierge = new Map<string, number>();
    for (const r of reservations) {
      if (r.paymentStatus !== 'paid') continue;
      revByConcierge.set(r.conciergeId, (revByConcierge.get(r.conciergeId) ?? 0) + Number(r.totalAmount));
    }
    const topConcierges = [...revByConcierge.entries()]
      .map(([id, revenue]) => ({ concierge_id: id, name: nameById.get(id) ?? '', revenue: round2(revenue) }))
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 5);

    const active = commissions.filter((c) => c.status !== 'refunded');
    res.json({
      months,
      monthly,
      reservations_by_status: reservationsByStatus,
      disputes_by_status: disputesByStatus,
      top_concierges: topConcierges,
      totals: {
        gmv: round2(commissions.reduce((s, c) => s + Number(c.platformAmount) + Number(c.ownerPayoutAmount), 0)),
        commission: round2(active.reduce((s, c) => s + Number(c.platformAmount), 0)),
        owner_net: round2(active.reduce((s, c) => s + Number(c.ownerPayoutAmount), 0)),
        paid_out: round2(payouts.reduce((s, p) => s + Number(p.amount), 0)),
        refunded_count: commissions.length - active.length,
      },
    });
  }),
);

// Parse the shared ledger filters (date range + entry type) from the query.
function ledgerWhere(req: { query: Record<string, unknown> }) {
  const where: Record<string, unknown> = {};
  const from = typeof req.query.from === 'string' ? new Date(req.query.from) : undefined;
  const to = typeof req.query.to === 'string' ? new Date(req.query.to) : undefined;
  const type = typeof req.query.type === 'string' ? req.query.type : undefined;
  const account = typeof req.query.account === 'string' ? req.query.account : undefined;
  if (from || to) where.occurredAt = { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) };
  if (type) where.entryType = type;
  if (account) where.account = account;
  return { where, from, to };
}

// GET /api/admin/ledger — paginated grand-livre entries + account balances + reconciliation
router.get(
  '/ledger',
  asyncHandler(async (req, res) => {
    const { where, from, to } = ledgerWhere(req);
    const take = Math.min(500, Math.max(1, Number(req.query.limit) || 100));
    const skip = Math.max(0, Number(req.query.offset) || 0);

    const [entries, total, summary] = await Promise.all([
      prisma.ledgerEntry.findMany({ where, orderBy: { occurredAt: 'desc' }, take, skip }),
      prisma.ledgerEntry.count({ where }),
      summarizeLedger({ from, to }),
    ]);

    res.json({
      entries: entries.map(serializeLedgerEntry),
      total,
      limit: take,
      offset: skip,
      balances: summary.balances,
      reconciled: summary.reconciled,
      net_in: summary.net_in,
      accounted: summary.accounted,
    });
  }),
);

// GET /api/admin/ledger/export.csv — full journal export (CSV)
router.get(
  '/ledger/export.csv',
  asyncHandler(async (req, res) => {
    const { where } = ledgerWhere(req);
    const entries = await prisma.ledgerEntry.findMany({ where, orderBy: { occurredAt: 'desc' } });
    const csv = toCsv(entries, [
      { key: 'occurred_at', header: 'Date', value: (e) => e.occurredAt.toISOString() },
      { key: 'entry_type', header: 'Événement', value: (e) => e.entryType },
      { key: 'account', header: 'Compte', value: (e) => e.account },
      { key: 'amount', header: 'Montant', value: (e) => Number(e.amount).toFixed(2) },
      { key: 'reference', header: 'Référence', value: (e) => e.reference },
      { key: 'description', header: 'Libellé', value: (e) => e.description },
      { key: 'owner_id', header: 'Propriétaire', value: (e) => e.ownerId ?? '' },
      { key: 'reservation_id', header: 'Réservation', value: (e) => e.reservationId ?? '' },
    ]);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="grand-livre.csv"');
    res.send(csv);
  }),
);

// GET /api/admin/users — list users with role
router.get(
  '/users',
  asyncHandler(async (_req, res) => {
    const users = await prisma.user.findMany({
      include: { profile: true, roles: true },
      orderBy: { createdAt: 'desc' },
    });
    res.json(
      users.map((u) => ({
        ...serializeProfile(u.profile),
        id: u.id,
        email: u.email,
        role: primaryRole(u.roles),
        is_active: u.isActive,
        // Un compte effacé (RGPD) reste en base pour les lignes comptables qui le
        // référencent. Sans cette date, la console le présentait comme un compte
        // suspendu ordinaire, réactivable d'un clic.
        deleted_at: u.deletedAt?.toISOString() ?? null,
        email_verified: u.emailVerifiedAt != null,
        mfa_enabled: u.totpEnabled,
        created_at: u.createdAt.toISOString(),
      })),
    );
  }),
);

// PATCH /api/admin/users/:id/role — set a user's role (replaces their role set)
router.patch(
  '/users/:id/role',
  validateBody(z.object({ role: z.enum(['cyclist', 'owner', 'admin']) })),
  asyncHandler(async (req, res) => {
    const role = req.body.role as Role;
    const target = req.params.id;

    // Même verrouillage que l'auto-suspension, en pire : `ADMIN_SIGNUP_ENABLED`
    // est désactivé en production, donc un admin qui se retire son propre rôle
    // ne peut plus être rétabli que par un accès direct à la base.
    if (target === req.user!.id) {
      throw new ApiError(400, 'Vous ne pouvez pas changer votre propre rôle');
    }

    // Sans cette vérification, un identifiant inconnu remontait la violation de
    // clé étrangère brute en 400 « Erreur de base de données ».
    const user = await prisma.user.findUnique({
      where: { id: target },
      select: { deletedAt: true, roles: { select: { role: true } } },
    });
    if (!user) throw new ApiError(404, 'Utilisateur introuvable');
    if (user.deletedAt) throw new ApiError(400, 'Ce compte a été supprimé');

    const previousRole = primaryRole(user.roles);
    await prisma.$transaction([
      prisma.userRole.deleteMany({ where: { userId: target } }),
      prisma.userRole.create({ data: { userId: target, role } }),
    ]);
    await recordAudit({
      actorId: req.user!.id,
      action: 'user.role_change',
      targetType: 'user',
      targetId: target,
      metadata: { from: previousRole, to: role },
      ip: req.ip,
    });
    res.json({ id: target, role });
  }),
);

// PATCH /api/admin/users/:id/status — suspend or reactivate an account.
// Suspending also revokes every refresh token so open sessions die with the next
// rotation; the access token itself is rejected immediately by `authenticate`.
router.patch(
  '/users/:id/status',
  validateBody(z.object({ is_active: z.boolean(), reason: z.string().max(500).optional() })),
  asyncHandler(async (req, res) => {
    const { is_active: isActive, reason } = req.body as { is_active: boolean; reason?: string };
    const target = req.params.id;

    // An admin locking themselves out would need another admin to undo it.
    if (target === req.user!.id) {
      throw new ApiError(400, 'Vous ne pouvez pas suspendre votre propre compte');
    }

    const user = await prisma.user.findUnique({
      where: { id: target },
      select: { id: true, deletedAt: true },
    });
    if (!user) {
      throw new ApiError(404, 'Utilisateur introuvable');
    }
    // `anonymizeUser` neutralise le compte en le désactivant : le réactiver
    // reviendrait à défaire la marque d'effacement.
    if (user.deletedAt && isActive) {
      throw new ApiError(400, 'Ce compte a été supprimé et ne peut pas être réactivé');
    }

    await prisma.user.update({ where: { id: target }, data: { isActive } });
    if (!isActive) {
      await revokeAllForUser(target);
    }

    await recordAudit({
      actorId: req.user!.id,
      action: isActive ? 'user.reactivate' : 'user.suspend',
      targetType: 'user',
      targetId: target,
      metadata: reason ? { reason } : {},
      ip: req.ip,
    });

    res.json({ id: target, is_active: isActive });
  }),
);

// GET /api/admin/audit-logs — sensitive-action journal, newest first.
// Optional filters: ?action=&target_type=&limit=&offset=
router.get(
  '/audit-logs',
  asyncHandler(async (req, res) => {
    const action = typeof req.query.action === 'string' ? req.query.action : undefined;
    const targetType = typeof req.query.target_type === 'string' ? req.query.target_type : undefined;
    const limit = Math.min(Number(req.query.limit) || 100, 500);
    const offset = Math.max(Number(req.query.offset) || 0, 0);

    const where = {
      ...(action ? { action } : {}),
      ...(targetType ? { targetType } : {}),
    };
    const [total, logs] = await Promise.all([
      prisma.auditLog.count({ where }),
      prisma.auditLog.findMany({
        where,
        include: { actor: { include: { profile: true } } },
        orderBy: { createdAt: 'desc' },
        take: limit,
        skip: offset,
      }),
    ]);
    res.json({ total, limit, offset, logs: logs.map(serializeAuditLog) });
  }),
);

// POST /api/admin/reminders/run — send due reservation reminders now (manual/cron).
router.post(
  '/reminders/run',
  asyncHandler(async (_req, res) => {
    const sent = await sendDueReminders();
    res.json({ sent });
  }),
);

export default router;
