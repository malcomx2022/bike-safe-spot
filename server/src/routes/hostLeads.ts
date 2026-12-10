import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma.js';
import { ApiError, asyncHandler } from '../http.js';
import { env } from '../env.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/authorize.js';
import { validateBody } from '../middleware/validate.js';
import { leadLimiter } from '../middleware/rateLimit.js';
import { recordAudit } from '../audit.js';
import { toCsv } from '../csv.js';
import { sendEmail, hostLeadConfirmationEmailHtml, hostLeadTeamEmailHtml } from '../email.js';
import { serializeHostLead } from '../serializers.js';

/**
 * Funnel d'acquisition des hôtes : demandes de la page « Devenir hôte » (/devenir-hote).
 * Même contrat que `employerLeads.ts` : réponse publique sans écho, pot de miel, doublon ignoré,
 * un seul accusé de réception par adresse et par 24 h, purge après 3 ans sans contact.
 * Les étapes (`HOST_LEAD_STATUSES`) suivent le pipeline commercial « Hôtes » : un prospect
 * `signed_up` a ouvert son compte hôte ; la suite (fiche soumise, approuvée) se lit dans l'app.
 */
const router = Router();

export const HOST_LEAD_STATUSES = ['new', 'contacted', 'meeting', 'signed_up', 'lost'] as const;
export const HOST_BUSINESS_TYPES = ['hotel', 'shop', 'cafe', 'bike_shop', 'parking', 'building', 'other'] as const;
/** Durée de conservation des prospects : 3 ans sans contact (repère CNIL pour la prospection). */
const RETENTION_MS = 3 * 365 * 24 * 3_600_000;
/** Même email et même établissement dans ce délai = renvoi ou double clic, pas une nouvelle demande. */
const DUPLICATE_WINDOW_MS = 24 * 3_600_000;
/** ponytail: liste et export plafonnés ; paginer si le volume de prospects le justifie. */
const LIST_LIMIT = 1000;

const optionalText = (max: number) =>
  z.string().trim().max(max).optional().transform((v) => v || null);

const leadSchema = z.object({
  business_name: z.string().trim().min(2, 'Indiquez le nom de l’établissement').max(120),
  business_type: z.enum(HOST_BUSINESS_TYPES, { error: 'Type d’établissement invalide' }),
  contact_name: z.string().trim().min(2, 'Indiquez votre nom').max(120),
  email: z.string().trim().email('Email invalide').max(254).transform((v) => v.toLowerCase()),
  phone: optionalText(30),
  address: optionalText(200),
  spots: z.number().int().min(1, 'Nombre de places invalide').max(1000, 'Nombre de places invalide'),
  message: optionalText(2000),
  source: z.string().trim().max(50).optional().transform((v) => v || 'landing'),
  /** Pot de miel : champ masqué, rempli seulement par les robots. */
  website: z.string().optional(),
});

/** Supprime les prospects restés sans contact au-delà de la durée de conservation. */
const purgeStaleLeads = () =>
  prisma.hostLead.deleteMany({ where: { updatedAt: { lt: new Date(Date.now() - RETENTION_MS) } } });

const findLeads = (status: unknown) =>
  prisma.hostLead.findMany({
    where: typeof status === 'string' && status ? { status } : {},
    orderBy: { createdAt: 'desc' },
    take: LIST_LIMIT,
  });

// POST /api/host-leads — public : demande d'un futur hôte. Réponse identique dans tous les cas.
router.post(
  '/',
  leadLimiter,
  validateBody(leadSchema),
  asyncHandler(async (req, res) => {
    const { website, ...lead } = req.body as z.infer<typeof leadSchema>;
    const accepted = () => res.status(201).json({ ok: true });
    if (website) return accepted();

    await purgeStaleLeads();
    const since = new Date(Date.now() - DUPLICATE_WINDOW_MS);
    const duplicate = await prisma.hostLead.findFirst({
      where: {
        email: lead.email,
        businessName: { equals: lead.business_name, mode: 'insensitive' },
        createdAt: { gte: since },
      },
      select: { id: true },
    });
    if (duplicate) return accepted();

    // Un seul accusé de réception par adresse et par 24 h (Lot N, comme les employeurs).
    const alreadyAcknowledged = await prisma.hostLead.count({
      where: { email: lead.email, createdAt: { gte: since } },
    });
    const created = await prisma.hostLead.create({
      data: {
        businessName: lead.business_name,
        businessType: lead.business_type,
        contactName: lead.contact_name,
        email: lead.email,
        phone: lead.phone,
        address: lead.address,
        spots: lead.spots,
        message: lead.message,
        source: lead.source,
      },
    });

    if (alreadyAcknowledged === 0) {
      await sendEmail({
        to: created.email,
        subject: 'Votre demande pour devenir hôte BikeConciergerie',
        html: hostLeadConfirmationEmailHtml(),
      });
    }
    // Objet fixe : aucune saisie publique dans un en-tête d'email.
    if (env.leadsNotifyEmail) {
      await sendEmail({ to: env.leadsNotifyEmail, subject: 'Nouveau prospect hôte', html: hostLeadTeamEmailHtml(created) });
    }
    accepted();
  }),
);

// GET /api/host-leads?status= — admin : prospects, du plus récent au plus ancien.
router.get(
  '/',
  authenticate,
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    await purgeStaleLeads();
    res.json((await findLeads(req.query.status)).map(serializeHostLead));
  }),
);

// GET /api/host-leads/export.csv?status= — admin : même liste en CSV (import CRM), tracé.
router.get(
  '/export.csv',
  authenticate,
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    await purgeStaleLeads();
    const leads = await findLeads(req.query.status);
    await recordAudit({
      actorId: req.user!.id,
      action: 'lead.export',
      targetType: 'host_lead',
      targetId: null,
      metadata: { count: leads.length, status: typeof req.query.status === 'string' ? req.query.status : null },
      ip: req.ip,
    });
    const csv = toCsv(leads, [
      { key: 'created_at', header: 'Reçu le', value: (l) => l.createdAt.toISOString() },
      { key: 'business_name', header: 'Établissement', value: (l) => l.businessName },
      { key: 'business_type', header: 'Type', value: (l) => l.businessType },
      { key: 'contact_name', header: 'Contact', value: (l) => l.contactName },
      { key: 'email', header: 'Email', value: (l) => l.email },
      { key: 'phone', header: 'Téléphone', value: (l) => l.phone },
      { key: 'address', header: 'Adresse', value: (l) => l.address },
      { key: 'spots', header: 'Places', value: (l) => l.spots },
      { key: 'message', header: 'Message', value: (l) => l.message },
      { key: 'status', header: 'Étape', value: (l) => l.status },
      { key: 'source', header: 'Source', value: (l) => l.source },
    ]);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="prospects-hotes.csv"');
    res.send(csv);
  }),
);

// PATCH /api/host-leads/:id — admin : étape du pipeline, tracée au journal d'audit.
router.patch(
  '/:id',
  authenticate,
  requireRole('admin'),
  validateBody(z.object({ status: z.enum(HOST_LEAD_STATUSES) })),
  asyncHandler(async (req, res) => {
    const lead = await prisma.hostLead.findUnique({ where: { id: req.params.id } });
    if (!lead) throw new ApiError(404, 'Prospect introuvable');
    const updated = await prisma.hostLead.update({ where: { id: lead.id }, data: { status: req.body.status } });
    await recordAudit({
      actorId: req.user!.id,
      action: 'lead.status_change',
      targetType: 'host_lead',
      targetId: lead.id,
      metadata: { from: lead.status, to: updated.status },
      ip: req.ip,
    });
    res.json(serializeHostLead(updated));
  }),
);

export default router;
