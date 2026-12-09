import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../prisma.js';
import { env } from '../env.js';
import { ApiError, asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/authorize.js';
import { validateBody } from '../middleware/validate.js';
import { recordAudit } from '../audit.js';
import { serializeInsurance, serializeHostInfo } from '../hostCompliance.js';
import { openEvidence, evidenceContentType } from '../evidence.js';
import { sendEmail, insuranceDecisionEmailHtml } from '../email.js';
import { toCsv, exportTooLarge } from '../csv.js';

/**
 * Lot AL — conformité, côté admin : vérification des attestations d'assurance (D1) et export
 * annuel des données DAC7 (D3). Tout est réservé aux admins et tracé.
 */
const router = Router();
router.use(authenticate, requireRole('admin'));

const page = (q: unknown, def: number, max: number) => {
  const n = Number(q);
  return Number.isInteger(n) && n >= 0 ? Math.min(n, max) : def;
};

// GET /api/compliance/insurance?status=pending|accepted|rejected — file de vérification, paginée.
router.get(
  '/insurance',
  asyncHandler(async (req, res) => {
    const status = z.enum(['pending', 'accepted', 'rejected']).catch('pending').parse(req.query.status);
    const limit = page(req.query.limit, 50, 100) || 50;
    const offset = page(req.query.offset, 0, 1_000_000);
    const where = { status };
    const [rows, total, counts] = await Promise.all([
      prisma.insuranceCertificate.findMany({
        where,
        orderBy: [{ createdAt: status === 'pending' ? 'asc' : 'desc' }, { id: 'asc' }],
        skip: offset,
        take: limit,
        include: { owner: { select: { email: true, profile: true } } },
      }),
      prisma.insuranceCertificate.count({ where }),
      prisma.insuranceCertificate.groupBy({ by: ['status'], _count: { _all: true } }),
    ]);
    res.json({
      certificates: rows.map((c) => ({
        ...serializeInsurance(c, { withReview: true }),
        owner_email: c.owner.email,
        owner_name: c.owner.profile?.fullName ?? null,
        host_info: serializeHostInfo(c.owner.profile),
      })),
      total,
      limit,
      offset,
      counts: Object.fromEntries(counts.map((c) => [c.status, c._count._all])),
    });
  }),
);

// GET /api/compliance/insurance/:id/file — le fichier, en flux, jamais en cache. Tracé.
router.get(
  '/insurance/:id/file',
  asyncHandler(async (req, res) => {
    const cert = await prisma.insuranceCertificate.findUnique({ where: { id: req.params.id } });
    if (!cert?.fileKey) throw new ApiError(404, 'Attestation introuvable');
    const stream = await openEvidence(cert.fileKey);
    await recordAudit({
      actorId: req.user!.id,
      action: 'insurance.read',
      targetType: 'insurance_certificate',
      targetId: cert.id,
      ip: req.ip,
    });
    const pdf = cert.fileKey.endsWith('.pdf');
    res.set({
      'Content-Type': evidenceContentType(cert.fileKey),
      'Cache-Control': 'private, no-store',
      // Un PDF peut porter du script : téléchargé, jamais affiché dans l'origine de l'API.
      'Content-Disposition': `${pdf ? 'attachment' : 'inline'}; filename="attestation-assurance${pdf ? '.pdf' : ''}"`,
      'X-Content-Type-Options': 'nosniff',
    });
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  }),
);

const decisionSchema = z.object({ reason: z.string().trim().min(3).max(500).optional() });

async function decide(req: import('express').Request, accepted: boolean) {
  const reason = (req.body as z.infer<typeof decisionSchema>).reason ?? '';
  if (!accepted && !reason) throw new ApiError(400, 'Motif du refus requis');
  // Passage conditionnel : deux admins ne tranchent pas la même attestation.
  const claimed = await prisma.insuranceCertificate.updateMany({
    where: { id: req.params.id, status: 'pending' },
    data: {
      status: accepted ? 'accepted' : 'rejected',
      reviewedById: req.user!.id,
      reviewedAt: new Date(),
      rejectionReason: accepted ? null : reason,
    },
  });
  const cert = await prisma.insuranceCertificate.findUnique({
    where: { id: req.params.id },
    include: { owner: { select: { email: true, deletedAt: true, profile: { select: { fullName: true } } } } },
  });
  if (!cert) throw new ApiError(404, 'Attestation introuvable');
  if (claimed.count === 0) throw new ApiError(409, 'Attestation déjà vérifiée');
  await recordAudit({
    actorId: req.user!.id,
    action: accepted ? 'insurance.accept' : 'insurance.reject',
    targetType: 'insurance_certificate',
    targetId: cert.id,
    metadata: accepted ? { valid_until: cert.validUntil.toISOString().slice(0, 10) } : { reason },
    ip: req.ip,
  });
  if (!cert.owner.deletedAt) {
    await sendEmail({
      to: cert.owner.email,
      subject: accepted ? "Attestation d'assurance acceptée" : "Attestation d'assurance refusée",
      html: insuranceDecisionEmailHtml({
        customerName: cert.owner.profile?.fullName ?? '',
        accepted,
        reason,
        profileUrl: `${env.appUrl.replace(/\/$/, '')}/profile`,
      }),
    });
  }
  return serializeInsurance(cert, { withReview: true });
}

// POST /api/compliance/insurance/:id/accept — attestation conforme (montants D1, échéance lisible).
router.post(
  '/insurance/:id/accept',
  validateBody(decisionSchema),
  asyncHandler(async (req, res) => {
    res.json(await decide(req, true));
  }),
);

// POST /api/compliance/insurance/:id/reject — refus motivé ; l'hôte en dépose une autre.
router.post(
  '/insurance/:id/reject',
  validateBody(decisionSchema),
  asyncHandler(async (req, res) => {
    res.json(await decide(req, false));
  }),
);

interface Dac7Row {
  owner_id: string;
  quarter: number;
  net: Prisma.Decimal;
  fees: Prisma.Decimal;
  activities: bigint;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Déclaration archivée à l'effacement (`erased_account_archives.tax_data`), même forme que `serializeHostInfo`. */
function archivedHostInfo(data: unknown): ReturnType<typeof serializeHostInfo> {
  const empty = serializeHostInfo(null);
  if (!data || typeof data !== 'object' || Array.isArray(data)) return empty;
  return { ...empty, ...(data as Partial<ReturnType<typeof serializeHostInfo>>) };
}

// GET /api/compliance/dac7?year=AAAA — export CSV annuel des vendeurs (hôtes) à déclarer :
// identité et données fiscales, montants nets revenant à l'hôte et frais de la plateforme par
// trimestre (date de la vente), nombre d'activités, adresses des sites. Tracé `dac7.export`.
router.get(
  '/dac7',
  asyncHandler(async (req, res) => {
    const year = Number(req.query.year);
    const now = new Date();
    if (!Number.isInteger(year) || year < 2023 || year > now.getUTCFullYear()) {
      throw new ApiError(400, 'Année invalide');
    }
    const from = new Date(Date.UTC(year, 0, 1));
    const to = new Date(Date.UTC(year + 1, 0, 1));
    // Une vente entièrement remboursée n'est pas une contrepartie : exclue.
    const rows = await prisma.$queryRaw<Dac7Row[]>`
      SELECT owner_id, EXTRACT(QUARTER FROM created_at)::int AS quarter,
             SUM(owner_payout_amount) AS net, SUM(commission_amount) AS fees, COUNT(*) AS activities
      FROM commissions
      WHERE created_at >= ${from} AND created_at < ${to} AND status <> 'refunded'
      GROUP BY owner_id, quarter`;
    const owners = [...new Set(rows.map((r) => r.owner_id))];
    const tooLarge = exportTooLarge(owners.length);
    if (tooLarge) throw new ApiError(413, tooLarge);

    const users = await prisma.user.findMany({
      where: { id: { in: owners } },
      select: {
        id: true,
        email: true,
        deletedAt: true,
        profile: true,
        legalArchive: { select: { email: true, fullName: true, taxData: true } },
        concierges: { where: { deletedAt: null }, select: { address: true, postalCode: true, city: true } },
      },
    });
    type Line = {
      id: string;
      email: string;
      name: string;
      host: ReturnType<typeof serializeHostInfo>;
      erased: boolean;
      sites: string;
      net: number[];
      fees: number[];
      activities: number;
    };
    const lines = new Map<string, Line>();
    for (const u of users) {
      lines.set(u.id, {
        id: u.id,
        email: u.deletedAt ? (u.legalArchive?.email ?? '') : u.email,
        name: u.deletedAt ? (u.legalArchive?.fullName ?? '') : (u.profile?.fullName ?? ''),
        // Hôte effacé : sa déclaration a été archivée avec son identité légale (gdpr.ts).
        host: u.deletedAt ? archivedHostInfo(u.legalArchive?.taxData) : serializeHostInfo(u.profile),
        erased: Boolean(u.deletedAt),
        sites: u.concierges.map((c) => [c.address, c.postalCode, c.city].filter(Boolean).join(' ')).join(' ; '),
        net: [0, 0, 0, 0],
        fees: [0, 0, 0, 0],
        activities: 0,
      });
    }
    for (const r of rows) {
      const line = lines.get(r.owner_id);
      if (!line) continue;
      line.net[r.quarter - 1] = round2(line.net[r.quarter - 1] + Number(r.net));
      line.fees[r.quarter - 1] = round2(line.fees[r.quarter - 1] + Number(r.fees));
      line.activities += Number(r.activities);
    }
    const q = [0, 1, 2, 3];
    const csv = toCsv([...lines.values()], [
      { key: 'owner_id', header: 'Identifiant hôte', value: (l) => l.id },
      { key: 'host_status', header: 'Qualité', value: (l) => l.host.host_status ?? 'non déclarée' },
      { key: 'name', header: 'Nom', value: (l) => l.name },
      { key: 'legal_name', header: 'Raison sociale', value: (l) => l.host.legal_name },
      { key: 'siret', header: 'SIRET', value: (l) => l.host.siret },
      { key: 'vat', header: 'TVA', value: (l) => l.host.vat_number },
      { key: 'birth_date', header: 'Date de naissance', value: (l) => l.host.birth_date },
      { key: 'tax_id', header: 'Numéro fiscal', value: (l) => l.host.tax_id },
      { key: 'tax_address', header: 'Adresse', value: (l) => l.host.tax_address },
      { key: 'email', header: 'Email', value: (l) => l.email },
      { key: 'erased', header: 'Compte effacé', value: (l) => (l.erased ? 'oui' : 'non') },
      ...q.map((i) => ({ key: `net_q${i + 1}`, header: `Net hôte T${i + 1}`, value: (l: Line) => l.net[i].toFixed(2) })),
      ...q.map((i) => ({ key: `fees_q${i + 1}`, header: `Frais plateforme T${i + 1}`, value: (l: Line) => l.fees[i].toFixed(2) })),
      { key: 'activities', header: "Nombre d'activités", value: (l) => l.activities },
      { key: 'sites', header: 'Adresses des sites', value: (l) => l.sites },
    ]);
    await recordAudit({
      actorId: req.user!.id,
      action: 'dac7.export',
      targetType: 'commission',
      metadata: { year, sellers: lines.size },
      ip: req.ip,
    });
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="dac7-${year}.csv"`,
      'Cache-Control': 'private, no-store',
    });
    res.send(csv);
  }),
);

export default router;
