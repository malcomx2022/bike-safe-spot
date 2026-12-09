import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma.js';
import { ApiError, asyncHandler } from '../http.js';
import { authenticate, optionalAuth } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/authorize.js';
import { validateBody } from '../middleware/validate.js';
import { leadLimiter } from '../middleware/rateLimit.js';
import { recordAudit } from '../audit.js';
import { sendEmail, reportReceivedEmailHtml, reportDecisionEmailHtml } from '../email.js';
import { alertAdmins } from '../adminAlerts.js';

/**
 * Lot AL (D3) — signalement de contenus (DSA, art. 16 et 17). Toute personne peut signaler une
 * fiche ou un avis ; le signalement est motivé, reçoit un accusé de réception (texte fixe), et un
 * admin rend une décision motivée, envoyée au signalant et, si une mesure est prise, à l'auteur
 * du contenu. La mesure elle-même (retrait d'un avis, suspension d'un site) passe par les outils
 * existants, tracés : la décision la décrit.
 */
const router = Router();

export const REPORT_CATEGORIES = ['illegal', 'fraud', 'misleading', 'offensive', 'personal_data', 'other'] as const;
const DAY_MS = 86_400_000;

const reportSchema = z.object({
  target_type: z.enum(['concierge', 'review']),
  target_id: z.string().uuid(),
  category: z.enum(REPORT_CATEGORIES),
  description: z.string().trim().min(10, 'Expliquez en quelques mots ce qui pose problème').max(2000),
  // Obligatoire sans compte : la décision doit pouvoir être notifiée (DSA art. 16.2.c).
  email: z.string().trim().toLowerCase().email().max(254).optional(),
});

function serializeReport(r: {
  id: string;
  targetType: string;
  targetId: string;
  category: string;
  description: string;
  status: string;
  decision: string | null;
  decidedAt: Date | null;
  createdAt: Date;
}) {
  return {
    id: r.id,
    target_type: r.targetType,
    target_id: r.targetId,
    category: r.category,
    description: r.description,
    status: r.status,
    decision: r.decision,
    decided_at: r.decidedAt ? r.decidedAt.toISOString() : null,
    created_at: r.createdAt.toISOString(),
  };
}

/** L'auteur du contenu visé : l'hôte d'une fiche, le cycliste d'un avis (null si introuvable). */
async function contentAuthor(targetType: string, targetId: string) {
  if (targetType === 'concierge') {
    const site = await prisma.conciergeService.findUnique({
      where: { id: targetId },
      select: { name: true, deletedAt: true, owner: { select: { email: true, deletedAt: true } } },
    });
    return site ? { label: `fiche « ${site.name} »`, email: site.owner.deletedAt ? null : site.owner.email, gone: Boolean(site.deletedAt) } : null;
  }
  const review = await prisma.review.findUnique({
    where: { id: targetId },
    select: { cyclist: { select: { email: true, deletedAt: true } } },
  });
  return review ? { label: 'avis', email: review.cyclist.deletedAt ? null : review.cyclist.email, gone: false } : null;
}

// POST /api/reports — signaler une fiche ou un avis (avec ou sans compte). Réponse sans écho.
router.post(
  '/',
  leadLimiter,
  optionalAuth,
  validateBody(reportSchema),
  asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof reportSchema>;
    const reporterId = req.user?.id ?? null;
    if (!reporterId && !body.email) throw new ApiError(400, 'Adresse email requise pour vous informer de la décision');
    const target = await contentAuthor(body.target_type, body.target_id);
    if (!target || target.gone) throw new ApiError(404, 'Contenu introuvable');

    const reporterEmail = reporterId ? null : body.email!;
    const since = new Date(Date.now() - DAY_MS);
    // Un même signalant ne signale pas deux fois le même contenu tant que le premier est ouvert.
    const duplicate = await prisma.contentReport.count({
      where: {
        targetType: body.target_type,
        targetId: body.target_id,
        status: 'open',
        ...(reporterId ? { reporterId } : { reporterEmail }),
      },
    });
    if (duplicate > 0) throw new ApiError(409, 'Vous avez déjà signalé ce contenu ; il est en cours d’examen');
    const recentFromAddress = reporterEmail
      ? await prisma.contentReport.count({ where: { reporterEmail, createdAt: { gte: since } } })
      : 0;
    if (reporterEmail && recentFromAddress >= 10) throw new ApiError(429, 'Trop de signalements, réessayez demain');

    const report = await prisma.contentReport.create({
      data: {
        targetType: body.target_type,
        targetId: body.target_id,
        category: body.category,
        description: body.description,
        reporterId,
        reporterEmail,
      },
    });

    // Accusé de réception : texte fixe, une fois par adresse et par 24 h (pas de relais d'emails).
    const to = reporterEmail ?? (reporterId ? (await prisma.user.findUnique({ where: { id: reporterId }, select: { email: true } }))?.email : null);
    if (to && (reporterId || recentFromAddress === 0)) {
      await sendEmail({ to, subject: 'Signalement reçu', html: reportReceivedEmailHtml() });
    }
    await alertAdmins('Nouveau signalement de contenu', [`Type : ${body.target_type}`, `Catégorie : ${body.category}`, `Signalement ${report.id}`]);
    res.status(201).json({ id: report.id, status: report.status });
  }),
);

// GET /api/reports/mine — les signalements faits depuis son compte, avec leur décision.
router.get(
  '/mine',
  authenticate,
  asyncHandler(async (req, res) => {
    const rows = await prisma.contentReport.findMany({
      where: { reporterId: req.user!.id },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.json({ reports: rows.map(serializeReport) });
  }),
);

// GET /api/reports?status=open|actioned|dismissed — file des signalements (admin), paginée.
router.get(
  '/',
  authenticate,
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const status = z.enum(['open', 'actioned', 'dismissed']).catch('open').parse(req.query.status);
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const where = { status };
    const [rows, total, counts] = await Promise.all([
      prisma.contentReport.findMany({
        where,
        orderBy: [{ createdAt: status === 'open' ? 'asc' : 'desc' }, { id: 'asc' }],
        skip: offset,
        take: limit,
      }),
      prisma.contentReport.count({ where }),
      prisma.contentReport.groupBy({ by: ['status'], _count: { _all: true } }),
    ]);
    // L'admin voit ce qui est visé (nom de la fiche, texte de l'avis), jamais l'adresse du signalant.
    const siteIds = rows.filter((r) => r.targetType === 'concierge').map((r) => r.targetId);
    const reviewIds = rows.filter((r) => r.targetType === 'review').map((r) => r.targetId);
    const [sites, reviews] = await Promise.all([
      prisma.conciergeService.findMany({ where: { id: { in: siteIds } }, select: { id: true, name: true, deletedAt: true } }),
      prisma.review.findMany({ where: { id: { in: reviewIds } }, select: { id: true, comment: true, rating: true, conciergeId: true } }),
    ]);
    const siteById = new Map(sites.map((s) => [s.id, s]));
    const reviewById = new Map(reviews.map((r) => [r.id, r]));
    res.json({
      reports: rows.map((r) => {
        const site = siteById.get(r.targetId);
        const review = reviewById.get(r.targetId);
        return {
          ...serializeReport(r),
          from_account: Boolean(r.reporterId),
          target:
            r.targetType === 'concierge'
              ? site
                ? { name: site.name, closed: Boolean(site.deletedAt) }
                : null
              : review
                ? { comment: review.comment, rating: review.rating, concierge_id: review.conciergeId }
                : null,
        };
      }),
      total,
      limit,
      offset,
      counts: Object.fromEntries(counts.map((c) => [c.status, c._count._all])),
    });
  }),
);

const decideSchema = z.object({
  outcome: z.enum(['actioned', 'dismissed']),
  decision: z.string().trim().min(10, 'Motivez la décision').max(2000),
});

// POST /api/reports/:id/decide — décision motivée (DSA art. 17), notifiée au signalant et, si une
// mesure est prise, à l'auteur du contenu.
router.post(
  '/:id/decide',
  authenticate,
  requireRole('admin'),
  validateBody(decideSchema),
  asyncHandler(async (req, res) => {
    const { outcome, decision } = req.body as z.infer<typeof decideSchema>;
    const claimed = await prisma.contentReport.updateMany({
      where: { id: req.params.id, status: 'open' },
      data: { status: outcome, decision, decidedById: req.user!.id, decidedAt: new Date() },
    });
    const report = await prisma.contentReport.findUnique({
      where: { id: req.params.id },
      include: { reporter: { select: { email: true, deletedAt: true } } },
    });
    if (!report) throw new ApiError(404, 'Signalement introuvable');
    if (claimed.count === 0) throw new ApiError(409, 'Signalement déjà traité');
    await recordAudit({
      actorId: req.user!.id,
      action: 'report.decide',
      targetType: 'content_report',
      targetId: report.id,
      metadata: { target_type: report.targetType, target_id: report.targetId, outcome, category: report.category },
      ip: req.ip,
    });
    const actioned = outcome === 'actioned';
    const reporterTo = report.reporter && !report.reporter.deletedAt ? report.reporter.email : report.reporterEmail;
    const author = await contentAuthor(report.targetType, report.targetId);
    if (reporterTo) {
      await sendEmail({
        to: reporterTo,
        subject: 'Décision sur votre signalement',
        html: reportDecisionEmailHtml({ audience: 'reporter', actioned, decision, target: author?.label ?? 'contenu' }),
      });
    }
    if (actioned && author?.email) {
      await sendEmail({
        to: author.email,
        subject: 'Décision sur votre contenu',
        html: reportDecisionEmailHtml({ audience: 'author', actioned, decision, target: author.label }),
      });
    }
    res.json(serializeReport(report));
  }),
);

export default router;
