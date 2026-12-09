import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma.js';
import { saleInclude, saleOf } from '../settlement.js';
import { ApiError, asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/authorize.js';
import { validateBody } from '../middleware/validate.js';
import { serializePayout } from '../serializers.js';
import { runPayouts, processPayout, cancelPayout, resumeStalePayouts, findUnknownTransfers } from '../payouts.js';
import { recordAudit } from '../audit.js';
import { exportTooLarge, toCsv } from '../csv.js';
import { generatePayoutBordereauPdf, type BordereauData } from '../pdf.js';
import { env } from '../env.js';
import { getStripe } from '../stripe.js';
import { refreshConnectAccount } from '../connect.js';
import { randomUUID } from 'node:crypto';
import { runExclusive } from '../scheduler.js';

const router = Router();

const payoutInclude = {
  owner: { include: { profile: true } },
  commissions: { include: saleInclude },
} as const;

// GET /api/payouts?scope=owner|admin&status=&limit=&offset= — lots de reversement, paginés
// (lot C : `limit` ≤ 100). `due_total` / `due_count` : lots encore à verser (en attente ou en
// échec) de tout le périmètre, calculés en base — pas sur la seule page affichée.
router.get(
  '/',
  authenticate,
  asyncHandler(async (req, res) => {
    const scope = typeof req.query.scope === 'string' ? req.query.scope : 'owner';
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 100);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    let base: { ownerId?: string } = {};
    if (scope === 'admin') {
      if (req.user!.role !== 'admin') throw new ApiError(403, 'Accès refusé');
    } else {
      base = { ownerId: req.user!.id };
    }
    const where = { ...base, ...(status ? { status } : {}) };
    const [payouts, total, due] = await Promise.all([
      prisma.payout.findMany({
        where,
        include: { owner: { include: { profile: true } } },
        orderBy: { createdAt: 'desc' },
        take: limit,
        skip: offset,
      }),
      prisma.payout.count({ where }),
      prisma.payout.aggregate({
        where: { ...base, status: { in: ['pending', 'failed'] } },
        _sum: { amount: true },
        _count: { _all: true },
      }),
    ]);
    res.json({
      payouts: payouts.map(serializePayout),
      total,
      limit,
      offset,
      due_total: Math.round(Number(due._sum.amount ?? 0) * 100) / 100,
      due_count: due._count._all,
    });
  }),
);

// GET /api/payouts/connect/status — owner: is their Stripe Connect payout account ready?
router.get(
  '/connect/status',
  authenticate,
  requireRole('owner', 'admin'),
  asyncHandler(async (req, res) => {
    const profile = await prisma.profile.findUnique({
      where: { id: req.user!.id },
      select: { stripeAccountId: true, payoutsEnabled: true },
    });
    const configured = Boolean(profile?.stripeAccountId);
    // Lot L : le cache (`account.updated`) peut manquer — webhook des comptes connectés non
    // configuré. Tant qu'il dit « pas prêt », on relit le compte chez Stripe (retour de
    // l'inscription, `?connect=done`) ; un compte prêt n'est pas relu à chaque affichage.
    const ready =
      configured && (profile!.payoutsEnabled || (await refreshConnectAccount(req.user!.id)));
    res.json({
      mock: !getStripe(),
      configured,
      payouts_enabled: ready,
    });
  }),
);

// POST /api/payouts/connect — owner: start/continue Stripe Connect onboarding.
router.post(
  '/connect',
  authenticate,
  requireRole('owner', 'admin'),
  asyncHandler(async (req, res) => {
    const stripe = getStripe();
    const profile = await prisma.profile.findUnique({
      where: { id: req.user!.id },
      select: { stripeAccountId: true },
    });
    if (!stripe) {
      // Mock mode: mark the account configured + payouts-enabled immediately.
      if (!profile?.stripeAccountId) {
        await prisma.profile.update({
          where: { id: req.user!.id },
          data: { stripeAccountId: `acct_mock_${randomUUID().slice(0, 8)}`, payoutsEnabled: true },
        });
      }
      return res.json({ mock: true, configured: true });
    }
    let accountId = profile?.stripeAccountId;
    if (!accountId) {
      // Lot L : la capacité `transfers` est demandée explicitement — sans elle, les virements
      // de la plateforme vers ce compte sont refusés par Stripe.
      const account = await stripe.accounts.create({
        type: 'express',
        capabilities: { transfers: { requested: true } },
        metadata: { owner_id: req.user!.id },
      });
      accountId = account.id;
      await prisma.profile.update({ where: { id: req.user!.id }, data: { stripeAccountId: accountId } });
    }
    const link = await stripe.accountLinks.create({
      account: accountId,
      refresh_url: `${env.appUrl}/owner/commissions?connect=refresh`,
      return_url: `${env.appUrl}/owner/commissions?connect=done`,
      type: 'account_onboarding',
    });
    res.json({ mock: false, url: link.url });
  }),
);

// GET /api/payouts/export.csv?scope=owner|admin&status=&from=&to= — accounting export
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
    if (from || to) {
      where.createdAt = { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) };
    }

    const tooLarge = exportTooLarge(await prisma.payout.count({ where }));
    if (tooLarge) throw new ApiError(413, tooLarge);
    const payouts = await prisma.payout.findMany({
      where,
      include: { owner: { include: { profile: true } } },
      orderBy: { createdAt: 'desc' },
    });

    const csv = toCsv(payouts, [
      { key: 'reference', header: 'Référence', value: (p) => p.reference },
      { key: 'owner_email', header: 'Propriétaire (email)', value: (p) => p.owner?.profile?.email ?? '' },
      { key: 'owner_name', header: 'Propriétaire (nom)', value: (p) => p.owner?.profile?.fullName ?? '' },
      { key: 'amount', header: 'Montant', value: (p) => Number(p.amount).toFixed(2) },
      { key: 'penalty_amount', header: 'Pénalités compensées', value: (p) => Number(p.penaltyAmount).toFixed(2) },
      { key: 'commission_count', header: 'Nb commissions', value: (p) => p.commissionCount },
      { key: 'status', header: 'Statut', value: (p) => p.status },
      { key: 'attempts', header: 'Tentatives', value: (p) => p.attempts },
      { key: 'created_at', header: 'Créé le', value: (p) => p.createdAt.toISOString() },
      { key: 'processed_at', header: 'Versé le', value: (p) => (p.processedAt ? p.processedAt.toISOString() : '') },
    ]);

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="reversements.csv"');
    res.send(csv);
  }),
);

// GET /api/payouts/unknown-transfers — admin. Lot AB : virements Stripe de lots inconnus de la
// base (restauration) ; tant qu'il en reste, aucun nouveau lot n'est créé (409).
router.get(
  '/unknown-transfers',
  authenticate,
  requireRole('admin'),
  asyncHandler(async (_req, res) => {
    let transfers;
    try {
      transfers = await findUnknownTransfers();
    } catch {
      throw new ApiError(502, 'Stripe ne répond pas : virements non vérifiés');
    }
    res.json({ transfers });
  }),
);

// POST /api/payouts/unknown-transfers/:transferId/acknowledge — admin, après rapprochement :
// le virement est reconnu (commissions vérifiées à la main), il ne bloque plus les versements.
router.post(
  '/unknown-transfers/:transferId/acknowledge',
  authenticate,
  requireRole('admin'),
  validateBody(z.object({ note: z.string().trim().min(3).max(500) })),
  asyncHandler(async (req, res) => {
    let transfers;
    try {
      transfers = await findUnknownTransfers();
    } catch {
      throw new ApiError(502, 'Stripe ne répond pas : virement non vérifié');
    }
    const transfer = transfers.find((t) => t.id === req.params.transferId);
    if (!transfer) throw new ApiError(404, 'Aucun virement inconnu avec cet identifiant');
    await prisma.acknowledgedTransfer.upsert({
      where: { transferId: transfer.id },
      create: {
        transferId: transfer.id,
        payoutRef: transfer.payout_ref,
        amount: transfer.amount,
        note: req.body.note,
      },
      update: {},
    });
    await recordAudit({
      actorId: req.user!.id,
      action: 'payout.transfer_acknowledge',
      targetType: 'platform',
      metadata: { transfer: transfer.id, amount: transfer.amount, payout_ref: transfer.payout_ref },
      ip: req.ip,
    });
    res.json({ ok: true, remaining: transfers.length - 1 });
  }),
);

// GET /api/payouts/:id — owner(own)/admin, with the included commissions
router.get(
  '/:id',
  authenticate,
  asyncHandler(async (req, res) => {
    const payout = await prisma.payout.findUnique({ where: { id: req.params.id }, include: payoutInclude });
    if (!payout) throw new ApiError(404, 'Reversement introuvable');
    if (payout.ownerId !== req.user!.id && req.user!.role !== 'admin') {
      throw new ApiError(403, 'Accès refusé');
    }
    res.json(serializePayout(payout));
  }),
);

// GET /api/payouts/:id/bordereau — owner(own)/admin, PDF remittance slip
router.get(
  '/:id/bordereau',
  authenticate,
  asyncHandler(async (req, res) => {
    const payout = await prisma.payout.findUnique({ where: { id: req.params.id }, include: payoutInclude });
    if (!payout) throw new ApiError(404, 'Reversement introuvable');
    if (payout.ownerId !== req.user!.id && req.user!.role !== 'admin') {
      throw new ApiError(403, 'Accès refusé');
    }

    const data: BordereauData = {
      reference: payout.reference,
      issuedAt: new Date(),
      status: payout.status,
      ownerName: payout.owner?.profile?.fullName ?? '',
      ownerEmail: payout.owner?.profile?.email ?? '',
      periodStart: payout.periodStart,
      periodEnd: payout.periodEnd,
      currency: env.stripeCurrency,
      total: Number(payout.amount),
      penalties: Number(payout.penaltyAmount),
      lines: payout.commissions.map((c: any) => ({
        reservationId: c.reservationId ?? c.overstayReservationId ?? '',
        conciergeName: `${saleOf<any>(c).reservation?.concierge?.name ?? ''}${saleOf<any>(c).overstay ? ' (dépassement)' : ''}`,
        date: saleOf<any>(c).overstay ? c.createdAt : (c.reservation?.startDate ?? c.createdAt),
        grossAmount: saleOf<any>(c).gross,
        commissionAmount: Number(c.commissionAmount),
        payoutAmount: Number(c.ownerPayoutAmount),
      })),
    };

    const pdf = await generatePayoutBordereauPdf(data);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="bordereau-${payout.reference}.pdf"`);
    res.send(pdf);
  }),
);

// POST /api/payouts/run — admin generates payout batches for the due commissions.
// Optional { period_start, period_end, auto_process } to bound the period and
// immediately attempt disbursement of the created batches.
router.post(
  '/run',
  authenticate,
  requireRole('admin'),
  validateBody(
    z.object({
      period_start: z.string().datetime().optional(),
      period_end: z.string().datetime().optional(),
      auto_process: z.boolean().optional(),
    }),
  ),
  asyncHandler(async (req, res) => {
    // Lot AA : même verrou que le planificateur et le cron (passage déjà en cours ⇒ 409).
    const { payouts, resumed } = await runExclusive('payouts', async () => {
      const created = await runPayouts({
        periodStart: req.body.period_start ? new Date(req.body.period_start) : undefined,
        periodEnd: req.body.period_end ? new Date(req.body.period_end) : undefined,
      });
      if (!req.body.auto_process) return { payouts: created, resumed: 0 };
      // Lot V : comme le planificateur, reprendre d'abord les lots restés en cours (lot Q).
      const resumedCount = await resumeStalePayouts();
      return { payouts: await Promise.all(created.map((p) => processPayout(p.id))), resumed: resumedCount };
    });

    const ids = payouts.map((p) => p.id);
    const full = await prisma.payout.findMany({
      where: { id: { in: ids } },
      include: { owner: { include: { profile: true } } },
      orderBy: { createdAt: 'desc' },
    });
    await recordAudit({
      actorId: req.user!.id,
      action: 'payout.run',
      targetType: 'payout',
      targetId: null,
      metadata: {
        created: full.length,
        auto_process: req.body.auto_process ?? false,
        resumed,
        period_start: req.body.period_start ?? null,
        period_end: req.body.period_end ?? null,
        payout_ids: ids,
      },
      ip: req.ip,
    });
    res.status(201).json({ created: full.length, resumed, payouts: full.map(serializePayout) });
  }),
);

// POST /api/payouts/:id/process — admin attempts disbursement (pending -> paid|failed)
router.post(
  '/:id/process',
  authenticate,
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const result = await processPayout(req.params.id);
    if (result?.notFound) throw new ApiError(404, 'Reversement introuvable');
    if (result?.invalid) {
      if (result.status === 'processing') {
        // Lot Q : un lot en cours n'est repris qu'après le délai de sécurité (virement en vol).
        throw new ApiError(409, 'Le virement de ce lot est en cours : réessayez dans quelques minutes');
      }
      throw new ApiError(400, `Un reversement « ${result.status} » ne peut pas être traité`);
    }
    await recordAudit({
      actorId: req.user!.id,
      action: 'payout.process',
      targetType: 'payout',
      targetId: req.params.id,
      metadata: { status: result?.status ?? null, amount: result ? Number(result.amount) : null },
      ip: req.ip,
    });
    res.json(serializePayout(result));
  }),
);

// POST /api/payouts/:id/retry — admin retries a failed payout (alias of process)
router.post(
  '/:id/retry',
  authenticate,
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const existing = await prisma.payout.findUnique({ where: { id: req.params.id } });
    if (!existing) throw new ApiError(404, 'Reversement introuvable');
    if (existing.status !== 'failed') {
      throw new ApiError(400, 'Seul un reversement en échec peut être relancé');
    }
    const result = await processPayout(req.params.id);
    await recordAudit({
      actorId: req.user!.id,
      action: 'payout.retry',
      targetType: 'payout',
      targetId: req.params.id,
      metadata: { status: result?.status ?? null },
      ip: req.ip,
    });
    res.json(serializePayout(result));
  }),
);

// POST /api/payouts/:id/cancel — admin cancels a pending/failed payout (releases commissions)
router.post(
  '/:id/cancel',
  authenticate,
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const result = await cancelPayout(req.params.id);
    if (result?.notFound) throw new ApiError(404, 'Reversement introuvable');
    if (result?.invalid) {
      // Lot Q : un lot en cours de virement (ou déjà viré) ne s'annule pas — 409.
      if (result.status === 'processing') {
        throw new ApiError(409, 'Un virement est en cours (ou déjà fait) pour ce lot : il ne peut plus être annulé');
      }
      throw new ApiError(400, `Un reversement « ${result.status} » ne peut pas être annulé`);
    }
    await recordAudit({
      actorId: req.user!.id,
      action: 'payout.cancel',
      targetType: 'payout',
      targetId: req.params.id,
      metadata: { status: result?.status ?? null },
      ip: req.ip,
    });
    res.json(serializePayout(result));
  }),
);

export default router;
