import { Router } from 'express';
import { z } from 'zod';
import type { Prisma, Role } from '@prisma/client';
import { prisma } from '../prisma.js';
import { ApiError, asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/authorize.js';
import { validateBody } from '../middleware/validate.js';
import { primaryRole } from '../auth/roles.js';
import {
  serializeProfile,
  serializeLedgerEntry,
  serializeAuditLog,
  serializeReservation,
  serializeConciergeForHost,
} from '../serializers.js';
import { summarizeLedger, accountBalances } from '../ledger.js';
import { recordAudit } from '../audit.js';
import { revokeAllForUser } from '../auth/refreshTokens.js';
import { pinKeySiteIdsOfUser, rotateSitePinKeys } from '../access.js';
import { runExclusive, runPendingExpiryCycle, runReminderCycle, runRetentionCycle } from '../scheduler.js';
import {
  OVERSTAY_FORMAL_NOTICE_DAYS,
  OVERSTAY_MANUAL_FOLLOW_UP_AMOUNT,
  OVERSTAY_REMINDER_DAYS,
} from '../overstay.js';
import { CANCELLATION_WARNING_AT, CANCELLATION_WINDOW_DAYS, RECIDIVISM_DAYS } from '../sanctions.js';
import { acceptedSanctions } from '../terms.js';
import { CSV_EXPORT_MAX_ROWS, exportTooLarge, toCsv } from '../csv.js';
import { closeUserStreams } from '../events.js';
import { reconcileWithStripe } from '../stripeReconciliation.js';
import { env } from '../env.js';
import { getSettings } from '../platformSettings.js';
import { listIntegrations, productionReadiness, testIntegration } from '../integrations.js';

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
      prisma.conciergeService.count({ where: { approvalStatus: 'pending', deletedAt: null } }),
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

/**
 * Fenêtre de reporting : les `months` derniers seaux mensuels UTC, mois courant
 * inclus. `from` borne toutes les requêtes — totaux et répartitions compris, qui
 * portaient jusqu'ici sur l'intégralité de la base quelle que soit la période
 * choisie : les tuiles annonçaient l'historique complet au-dessus d'un graphique
 * limité au trimestre.
 */
function reportWindow(monthsRaw: unknown) {
  const months = Math.min(24, Math.max(1, Number(monthsRaw) || 6));
  const now = new Date();
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (months - 1), 1));
  const buckets = Array.from({ length: months }, (_, idx) => {
    const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + idx, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  });
  return { months, from, buckets };
}

const monthKey = (date: Date) =>
  `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Agrégats de la période. Tout est calculé en base — `/admin/stats` a cessé de
 * charger des lignes lors d'une revue précédente, cette route faisait encore
 * quatre `findMany` sans borne puis agrégeait en JavaScript.
 */
async function buildReport(from: Date, buckets: string[]) {
  const [
    commissionTotals,
    activeCommission,
    refundedCount,
    payoutTotal,
    reservationsByStatusRows,
    disputesByStatusRows,
    topRows,
    commissionSeries,
    payoutSeries,
    reservationSeries,
  ] = await Promise.all([
    // GMV = part plateforme + part propriétaire, remboursements inclus (volume
    // transigé) ; commission et net propriétaire les excluent, comme /admin/stats.
    prisma.commission.aggregate({
      where: { createdAt: { gte: from } },
      _sum: { platformAmount: true, ownerPayoutAmount: true },
    }),
    prisma.commission.aggregate({
      where: { createdAt: { gte: from }, status: { not: 'refunded' } },
      _sum: { platformAmount: true, ownerPayoutAmount: true },
    }),
    prisma.commission.count({ where: { createdAt: { gte: from }, status: 'refunded' } }),
    prisma.payout.aggregate({
      where: { status: 'paid', processedAt: { gte: from } },
      _sum: { amount: true },
    }),
    prisma.reservation.groupBy({
      by: ['status'],
      where: { createdAt: { gte: from } },
      _count: { _all: true },
    }),
    prisma.dispute.groupBy({
      by: ['status'],
      where: { createdAt: { gte: from } },
      _count: { _all: true },
    }),
    prisma.reservation.groupBy({
      by: ['conciergeId'],
      where: { createdAt: { gte: from }, paymentStatus: { in: ['paid', 'partially_refunded'] } },
      _sum: { totalAmount: true },
      orderBy: { _sum: { totalAmount: 'desc' } },
      take: 5,
    }),
    // Séries mensuelles : `groupBy(['createdAt'])` grouperait sur l'horodatage
    // exact, soit une ligne par enregistrement. `date_trunc` agrège réellement,
    // et ne ramène qu'une ligne par mois.
    prisma.$queryRaw<{ month: Date; gmv: unknown; commission: unknown }[]>`
      SELECT date_trunc('month', "created_at") AS month,
             SUM("platform_amount" + "owner_payout_amount") AS gmv,
             SUM(CASE WHEN "status" <> 'refunded' THEN "platform_amount" ELSE 0 END) AS commission
        FROM "commissions"
       WHERE "created_at" >= ${from}
       GROUP BY 1`,
    prisma.$queryRaw<{ month: Date; payouts: unknown }[]>`
      SELECT date_trunc('month', "processed_at") AS month, SUM("amount") AS payouts
        FROM "payouts"
       WHERE "status" = 'paid' AND "processed_at" >= ${from}
       GROUP BY 1`,
    prisma.$queryRaw<{ month: Date; reservations: bigint }[]>`
      SELECT date_trunc('month', "created_at") AS month, COUNT(*) AS reservations
        FROM "reservations"
       WHERE "created_at" >= ${from}
       GROUP BY 1`,
  ]);

  const series = new Map(
    buckets.map((m) => [m, { month: m, gmv: 0, commission: 0, payouts: 0, reservations: 0 }]),
  );
  for (const row of commissionSeries) {
    const b = series.get(monthKey(new Date(row.month)));
    if (!b) continue;
    b.gmv = Number(row.gmv ?? 0);
    b.commission = Number(row.commission ?? 0);
  }
  for (const row of payoutSeries) {
    const b = series.get(monthKey(new Date(row.month)));
    if (b) b.payouts = Number(row.payouts ?? 0);
  }
  for (const row of reservationSeries) {
    const b = series.get(monthKey(new Date(row.month)));
    if (b) b.reservations = Number(row.reservations ?? 0);
  }

  const conciergeIds = topRows.map((r) => r.conciergeId);
  const names = conciergeIds.length
    ? await prisma.conciergeService.findMany({
        where: { id: { in: conciergeIds } },
        select: { id: true, name: true },
      })
    : [];
  const nameById = new Map(names.map((c) => [c.id, c.name]));

  const num = (v: unknown) => Number(v ?? 0);
  return {
    monthly: buckets.map((m) => {
      const b = series.get(m)!;
      return {
        month: m,
        gmv: round2(b.gmv),
        commission: round2(b.commission),
        payouts: round2(b.payouts),
        reservations: b.reservations,
      };
    }),
    reservations_by_status: Object.fromEntries(
      reservationsByStatusRows.map((r) => [r.status, r._count._all]),
    ),
    disputes_by_status: Object.fromEntries(
      disputesByStatusRows.map((d) => [d.status, d._count._all]),
    ),
    top_concierges: topRows.map((r) => ({
      concierge_id: r.conciergeId,
      name: nameById.get(r.conciergeId) ?? '',
      revenue: round2(num(r._sum.totalAmount)),
    })),
    totals: {
      gmv: round2(
        num(commissionTotals._sum.platformAmount) + num(commissionTotals._sum.ownerPayoutAmount),
      ),
      commission: round2(num(activeCommission._sum.platformAmount)),
      owner_net: round2(num(activeCommission._sum.ownerPayoutAmount)),
      paid_out: round2(num(payoutTotal._sum.amount)),
      refunded_count: refundedCount,
    },
  };
}

// GET /api/admin/reports?months=6 — time-series KPIs + breakdowns for the dashboard
router.get(
  '/reports',
  asyncHandler(async (req, res) => {
    const { months, from, buckets } = reportWindow(req.query.months);
    const report = await buildReport(from, buckets);
    res.json({ months, period_start: from.toISOString(), ...report });
  }),
);

// GET /api/admin/reports/export.csv?months=6 — la série mensuelle et les totaux
// de la période affichée, au même format que les autres exports comptables.
router.get(
  '/reports/export.csv',
  asyncHandler(async (req, res) => {
    const { months, from, buckets } = reportWindow(req.query.months);
    const report = await buildReport(from, buckets);

    const rows = [
      ...report.monthly.map((m) => ({ ...m, label: m.month })),
      {
        label: `Total ${months} mois`,
        gmv: report.totals.gmv,
        commission: report.totals.commission,
        payouts: report.totals.paid_out,
        reservations: report.monthly.reduce((s, m) => s + m.reservations, 0),
      },
    ];

    const csv = toCsv(rows, [
      { key: 'month', header: 'Mois', value: (r) => r.label },
      { key: 'gmv', header: 'Volume (GMV)', value: (r) => r.gmv.toFixed(2) },
      { key: 'commission', header: 'Commission plateforme', value: (r) => r.commission.toFixed(2) },
      { key: 'payouts', header: 'Reversé', value: (r) => r.payouts.toFixed(2) },
      { key: 'reservations', header: 'Réservations', value: (r) => r.reservations },
    ]);

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="reporting-${months}-mois.csv"`);
    res.send(csv);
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

    const [entries, total, filteredBalances, summary] = await Promise.all([
      prisma.ledgerEntry.findMany({ where, orderBy: { occurredAt: 'desc' }, take, skip }),
      prisma.ledgerEntry.count({ where }),
      // Les soldes suivent le filtre affiché ; ils portaient jusqu'ici sur toute
      // la table, juste au-dessus d'un journal filtré, sans que rien ne le dise.
      accountBalances(where),
      summarizeLedger({ from, to }),
    ]);

    res.json({
      entries: entries.map(serializeLedgerEntry),
      total,
      limit: take,
      offset: skip,
      balances: filteredBalances,
      /** Périmètre des soldes ci-dessus : `filtered` dès qu'un filtre est actif. */
      balances_scope: Object.keys(where).length > 0 ? 'filtered' : 'all',
      // La réconciliation ignore les filtres type/compte à dessein (cf. ledger.ts).
      reconciled: summary.reconciled,
      net_in: summary.net_in,
      accounted: summary.accounted,
      reconciliation_scope: from || to ? 'range' : 'all',
    });
  }),
);

// GET /api/admin/reconciliation/stripe (30 derniers jours par défaut) — rapproche nos écritures de ce que Stripe a réellement
// encaissé, remboursé et transféré. Lecture seule, à la demande (appels Stripe).
const reconciliationQuery = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});
router.get(
  '/reconciliation/stripe',
  asyncHandler(async (req, res) => {
    const parsed = reconciliationQuery.safeParse(req.query);
    if (!parsed.success) throw new ApiError(400, 'Dates invalides');
    const { from, to } = parsed.data;
    if (from && to && from >= to) throw new ApiError(400, 'La date de début doit précéder la date de fin');
    if (from && to && to.getTime() - from.getTime() > 366 * 86_400_000) {
      throw new ApiError(400, 'Fenêtre limitée à un an');
    }
    res.json(await reconcileWithStripe({ from, to }));
  }),
);
// GET /api/admin/ledger/export.csv — full journal export (CSV)
router.get(
  '/ledger/export.csv',
  asyncHandler(async (req, res) => {
    const { where } = ledgerWhere(req);
    const tooLarge = exportTooLarge(await prisma.ledgerEntry.count({ where }));
    if (tooLarge) throw new ApiError(413, tooLarge);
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

// GET /api/admin/users?q=&role=&limit=&offset= — lot C : liste paginée (`limit` ≤ 100), la
// recherche (email, nom) et le filtre de rôle sont appliqués en base, pas sur une page.
// `active` compte les comptes non effacés du périmètre filtré.
router.get(
  '/users',
  asyncHandler(async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const role = typeof req.query.role === 'string' && ['cyclist', 'owner', 'admin'].includes(req.query.role)
      ? (req.query.role as Role)
      : undefined;
    const limit = Math.min(Math.max(Number(req.query.limit) || 25, 1), 100);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const where: Prisma.UserWhereInput = {
      ...(role ? { roles: { some: { role } } } : {}),
      ...(q
        ? {
            OR: [
              { email: { contains: q, mode: 'insensitive' } },
              { profile: { fullName: { contains: q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
    const [users, total, active] = await Promise.all([
      prisma.user.findMany({
        where,
        include: { profile: true, roles: true },
        orderBy: { createdAt: 'desc' },
        take: limit,
        skip: offset,
      }),
      prisma.user.count({ where }),
      // Comptes non effacés de toute la plateforme : le compteur du titre ne suit pas le filtre.
      prisma.user.count({ where: { deletedAt: null } }),
    ]);
    res.json({
      total,
      limit,
      offset,
      active,
      users: users.map((u) => ({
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
    });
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
    // Lot N : un flux des approbations ouvert garde le périmètre de l'ancien rôle : fermé.
    closeUserStreams(target);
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
      select: { id: true, deletedAt: true, isActive: true },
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
      // Lot AD (S2) : le paquet hors ligne déjà reçu permettait encore de fabriquer des PIN
      // valides ; la clé des sites qu'il contrôlait change (le personnel restant la recharge).
      if (user.isActive) await rotateSitePinKeys(await pinKeySiteIdsOfUser(target), 'account_suspended', req.user!.id);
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

/**
 * Plafond de l'export CSV du journal d'audit.
 *
 * Le journal grossit sans limite (chaque connexion y écrit) : le charger
 * entièrement en mémoire pour le sérialiser n'est pas tenable. Le plafond est
 * renvoyé avec la liste pour que la page le dise plutôt que de livrer un export
 * silencieusement tronqué à un auditeur.
 */
const AUDIT_EXPORT_LIMIT = CSV_EXPORT_MAX_ROWS;

// Filtres partagés du journal d'audit (action, type de cible, période).
function auditWhere(req: { query: Record<string, unknown> }) {
  const action = typeof req.query.action === 'string' ? req.query.action : undefined;
  const targetType = typeof req.query.target_type === 'string' ? req.query.target_type : undefined;
  const from = typeof req.query.from === 'string' ? new Date(req.query.from) : undefined;
  const to = typeof req.query.to === 'string' ? new Date(req.query.to) : undefined;
  if ((from && Number.isNaN(from.getTime())) || (to && Number.isNaN(to.getTime()))) {
    throw new ApiError(400, 'Période invalide');
  }
  return {
    ...(action ? { action } : {}),
    ...(targetType ? { targetType } : {}),
    ...(from || to
      ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
      : {}),
  };
}

// GET /api/admin/audit-logs — sensitive-action journal, newest first.
// Optional filters: ?action=&target_type=&from=&to=&limit=&offset=
router.get(
  '/audit-logs',
  asyncHandler(async (req, res) => {
    const where = auditWhere(req);
    const limit = Math.min(Number(req.query.limit) || 100, 500);
    const offset = Math.max(Number(req.query.offset) || 0, 0);

    const [total, logs] = await Promise.all([
      prisma.auditLog.count({ where }),
      prisma.auditLog.findMany({
        where,
        include: { actor: { include: { profile: true, roles: true } } },
        orderBy: { createdAt: 'desc' },
        take: limit,
        skip: offset,
      }),
    ]);
    res.json({
      total,
      limit,
      offset,
      export_limit: AUDIT_EXPORT_LIMIT,
      logs: logs.map(serializeAuditLog),
    });
  }),
);

// GET /api/admin/audit-logs/export.csv — le journal transmis à un auditeur,
// filtres compris. C'était le seul écran comptable sans export.
router.get(
  '/audit-logs/export.csv',
  asyncHandler(async (req, res) => {
    // Lot N : au-delà du plafond, refus (413) plutôt qu'un fichier tronqué remis à un auditeur ;
    // l'export sort des adresses IP et des emails de la plateforme : il est tracé.
    const where = auditWhere(req);
    const tooLarge = exportTooLarge(await prisma.auditLog.count({ where }));
    if (tooLarge) throw new ApiError(413, tooLarge);
    const logs = await prisma.auditLog.findMany({
      where,
      include: { actor: { include: { profile: true, roles: true } } },
      orderBy: { createdAt: 'desc' },
      take: AUDIT_EXPORT_LIMIT,
    });
    await recordAudit({
      actorId: req.user!.id,
      action: 'audit.export',
      targetType: 'audit_log',
      targetId: null,
      metadata: {
        count: logs.length,
        filters: {
          action: typeof req.query.action === 'string' ? req.query.action : null,
          target_type: typeof req.query.target_type === 'string' ? req.query.target_type : null,
          from: typeof req.query.from === 'string' ? req.query.from : null,
          to: typeof req.query.to === 'string' ? req.query.to : null,
        },
      },
      ip: req.ip,
    });

    const csv = toCsv(logs, [
      { key: 'created_at', header: 'Date', value: (l) => l.createdAt.toISOString() },
      { key: 'actor_email', header: 'Acteur (email)', value: (l) => l.actor?.email ?? '' },
      { key: 'actor_name', header: 'Acteur (nom)', value: (l) => l.actor?.profile?.fullName ?? '' },
      { key: 'action', header: 'Action', value: (l) => l.action },
      { key: 'target_type', header: 'Type de cible', value: (l) => l.targetType },
      { key: 'target_id', header: 'Cible', value: (l) => l.targetId ?? '' },
      { key: 'ip', header: 'Adresse IP', value: (l) => l.ip ?? '' },
      { key: 'metadata', header: 'Détails', value: (l) => (l.metadata ? JSON.stringify(l.metadata) : '') },
    ]);

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="journal-audit.csv"');
    res.send(csv);
  }),
);

// POST /api/admin/reminders/run — send due reservation reminders now (manual/cron), ainsi
// que les relances des dépassements impayés.
router.post(
  '/reminders/run',
  asyncHandler(async (_req, res) => {
    // Lot V : le même passage que le planificateur ; une étape en échec n'arrête plus les autres.
    // Lot AA : même verrou que le planificateur et le cron (déjà en cours ⇒ 409).
    const { result, failed } = await runExclusive('reminders', runReminderCycle);
    if (failed.length > 0) throw new ApiError(500, `Passage incomplet : ${failed.join(', ')}`);
    res.json(result);
  }),
);

// POST /api/admin/retention/run — purge de conservation à la demande (ou cron externe) :
// jetons expirés, puis durées fixées par le déploiement. Tracée : elle supprime des données.
router.post(
  '/retention/run',
  asyncHandler(async (req, res) => {
    // Lot AA : le passage du planificateur, sous le même verrou (déjà en cours ⇒ 409).
    const run = await runExclusive('retention', runRetentionCycle);
    await recordAudit({
      actorId: req.user!.id,
      action: 'retention.run',
      targetType: 'platform',
      metadata: run,
      ip: req.ip,
    });
    res.json(run);
  }),
);

// GET /api/admin/integrations — état des services externes (Stripe, emails, push, stockage,
// Redis, traçage, tâches) et liste « prêt pour la mise en ligne ». Lecture de la configuration
// de cette instance : aucune valeur de secret n'en sort, rien ne s'y modifie.
router.get(
  '/integrations',
  asyncHandler(async (_req, res) => {
    res.json({ environment: env.nodeEnv, services: listIntegrations(), readiness: productionReadiness(await getSettings()) });
  }),
);

/** Lot AH (S3) : tests d'un même service par admin sur la fenêtre (429 au-delà). */
export const INTEGRATION_TEST_MAX = 5;
export const INTEGRATION_TEST_WINDOW_MS = 10 * 60_000;

// POST /api/admin/integrations/:id/test — test sans effet de bord d'un service (lecture Stripe,
// email ou notification à l'admin lui-même, accès au stockage, PING Redis). Une panne du service
// répond 200 avec `ok: false` ; un service sans test répond 409. Tracé (`integration.test`).
router.post(
  '/integrations/:id/test',
  asyncHandler(async (req, res) => {
    const service = listIntegrations().find((s) => s.id === req.params.id);
    if (!service) throw new ApiError(404, 'Service inconnu');
    if (!service.testable) {
      throw new ApiError(409, 'Ce service n’a pas de test : il n’est pas configuré ou ne s’y prête pas');
    }
    // Lot AH (S3) : chaque test appelle un service externe (un email, une notification, Stripe) ;
    // une session d'admin volée ou un double clic répété ne doit pas en envoyer sans fin.
    // Compté sur le journal (`integration.test`), donc commun à toutes les instances.
    const recent = await prisma.auditLog.count({
      where: {
        actorId: req.user!.id,
        action: 'integration.test',
        targetId: service.id,
        createdAt: { gt: new Date(Date.now() - INTEGRATION_TEST_WINDOW_MS) },
      },
    });
    if (recent >= INTEGRATION_TEST_MAX) {
      throw new ApiError(429, 'Trop de tests de ce service : réessayez dans quelques minutes.');
    }
    const result = await testIntegration(service.id, { id: req.user!.id, email: req.user!.email });
    await recordAudit({
      actorId: req.user!.id,
      action: 'integration.test',
      targetType: 'platform',
      targetId: service.id,
      metadata: { ok: result.ok },
      ip: req.ip,
    });
    res.json(result);
  }),
);

// GET /api/admin/legal-archive/:userId — identité légale d'un hôte dont le compte a été effacé
// (DSA, comptabilité), gardée hors de toute fiche publique. Lecture tracée : seul un besoin
// légal (réquisition, contrôle, litige comptable) la justifie.
router.get(
  '/legal-archive/:userId',
  asyncHandler(async (req, res) => {
    if (!/^[0-9a-f-]{36}$/i.test(req.params.userId)) throw new ApiError(404, 'Aucune identité gardée pour ce compte');
    const archive = await prisma.erasedAccountArchive.findUnique({ where: { userId: req.params.userId } });
    if (!archive) throw new ApiError(404, 'Aucune identité gardée pour ce compte');
    await recordAudit({
      actorId: req.user!.id,
      action: 'legal_archive.read',
      targetType: 'user',
      targetId: archive.userId,
      ip: req.ip,
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      user_id: archive.userId,
      email: archive.email,
      full_name: archive.fullName,
      phone: archive.phone,
      stripe_account_id: archive.stripeAccountId,
      erased_at: archive.erasedAt.toISOString(),
      kyc_retain_until: archive.kycRetainUntil.toISOString(),
      accounting_retain_until: archive.accountingRetainUntil.toISOString(),
    });
  }),
);

const OVERSTAY_STATUSES = ['pending', 'paid', 'partially_refunded', 'refunded', 'waived'] as const;

// GET /api/admin/overstays?status=pending — dépassements à suivre : impayés (avec leurs
// relances) ou encaissés (à rembourser au besoin). Plus anciens d'abord pour les impayés.
router.get(
  '/overstays',
  asyncHandler(async (req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status : 'pending';
    if (!(OVERSTAY_STATUSES as readonly string[]).includes(status)) throw new ApiError(400, 'Statut inconnu');
    const limit = Math.min(Number(req.query.limit) || 50, 200);
    const rows = await prisma.reservation.findMany({
      where: { overstayStatus: status },
      include: { concierge: true, cyclist: { include: { profile: true } } },
      orderBy: status === 'pending' ? { overstayDueAt: 'asc' } : { updatedAt: 'desc' },
      take: limit,
    });
    const total = await prisma.reservation.aggregate({
      where: { overstayStatus: status },
      _sum: { overstayAmount: true },
      _count: { _all: true },
    });
    res.json({
      count: total._count._all,
      amount: Number(total._sum.overstayAmount ?? 0),
      overstays: rows.map((r) => {
        const finalSent = r.overstayReminders >= OVERSTAY_REMINDER_DAYS.length;
        return {
          ...serializeReservation(r),
          // § 7.1 : restriction active (mise en demeure + 8 jours) et suivi manuel dès 50 €.
          overstay_restricted:
            r.overstayStatus === 'pending' &&
            Boolean(r.overstayFormalNoticeAt) &&
            r.overstayFormalNoticeAt!.getTime() <= Date.now() - OVERSTAY_FORMAL_NOTICE_DAYS * 86_400_000,
          manual_follow_up:
            r.overstayStatus === 'pending' && finalSent && Number(r.overstayAmount ?? 0) >= OVERSTAY_MANUAL_FOLLOW_UP_AMOUNT,
        };
      }),
    });
  }),
);

// POST /api/admin/reservations/expire-pending/run — annule maintenant les réservations en
// attente échues (P1-11 ; manuel ou cron externe).
router.post(
  '/reservations/expire-pending/run',
  asyncHandler(async (_req, res) => {
    const { result, failed } = await runExclusive('expire-pending', runPendingExpiryCycle);
    if (failed.length > 0) throw new ApiError(500, `Passage incomplet : ${failed.join(', ')}`);
    res.json(result);
  }),
);

// GET /api/admin/sanctions — annulations répétées (DECISIONS_JURIDIQUES § 7.3) : sites ayant au
// moins 2 annulations d'hôte (pénalités non remises) sur 90 jours, procédures ouvertes et
// suspensions en cours. Sert à décider ; rien n'est décidé ici.
router.get(
  '/sanctions',
  asyncHandler(async (_req, res) => {
    const now = new Date();
    const since = new Date(now.getTime() - CANCELLATION_WINDOW_DAYS * 86_400_000);
    const penalties = await prisma.hostPenalty.findMany({
      where: { status: { not: 'waived' }, createdAt: { gte: since } },
      select: { reservation: { select: { conciergeId: true } } },
    });
    const counts = new Map<string, number>();
    for (const p of penalties) counts.set(p.reservation.conciergeId, (counts.get(p.reservation.conciergeId) ?? 0) + 1);
    const flagged = [...counts.entries()].filter(([, n]) => n >= CANCELLATION_WARNING_AT).map(([id]) => id);
    const sites = await prisma.conciergeService.findMany({
      where: {
        OR: [
          { id: { in: flagged } },
          { sanctionNoticeAt: { not: null } },
          { suspendedUntil: { gt: now } },
        ],
      },
      include: { owner: { include: { profile: true } } },
    });
    const suspensions = await prisma.auditLog.findMany({
      where: {
        action: 'concierge.suspend',
        targetId: { in: sites.map((s) => s.id) },
        createdAt: { gte: new Date(now.getTime() - RECIDIVISM_DAYS * 86_400_000) },
      },
      select: { targetId: true, createdAt: true },
    });
    const rows = sites
      .map((site) => {
        const past = suspensions.filter((a) => a.targetId === site.id);
        return {
          ...serializeConciergeForHost(site),
          cancellations: counts.get(site.id) ?? 0,
          owner_accepted_terms: acceptedSanctions(site.owner.termsVersion),
          // Une suspension prononcée dans les 12 mois : une nouvelle serait une récidive.
          suspensions_12_months: past.length,
        };
      })
      .sort((a, b) => b.cancellations - a.cancellations);
    res.json({ window_days: CANCELLATION_WINDOW_DAYS, sites: rows });
  }),
);

export default router;
