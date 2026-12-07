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
import { sendEmail, employerLeadConfirmationEmailHtml, employerLeadTeamEmailHtml } from '../email.js';
import { serializeEmployerLead } from '../serializers.js';

const router = Router();

const LEAD_STATUSES = ['new', 'contacted', 'qualified', 'lost'] as const;
/** Durée de conservation des prospects : 3 ans sans contact (repère CNIL pour la prospection, D4). */
const RETENTION_MS = 3 * 365 * 24 * 3_600_000;
/** Même email et même entreprise dans ce délai = renvoi ou double clic, pas une nouvelle demande. */
const DUPLICATE_WINDOW_MS = 24 * 3_600_000;
/** ponytail: liste et export plafonnés ; paginer si le volume de prospects le justifie. */
const LIST_LIMIT = 1000;

const optionalText = (max: number) =>
  z.string().trim().max(max).optional().transform((v) => v || null);

const leadSchema = z.object({
  company: z.string().trim().min(2, 'Indiquez le nom de l’entreprise').max(120),
  siret: z
    .string()
    .optional()
    .transform((v) => v?.replace(/\s/g, '') || null)
    .refine((v) => v === null || /^\d{14}$/.test(v), 'Le SIRET compte 14 chiffres'),
  contact_name: z.string().trim().min(2, 'Indiquez votre nom').max(120),
  email: z.string().trim().email('Email invalide').max(254).transform((v) => v.toLowerCase()),
  phone: optionalText(30),
  employees: z.number().int().min(1, 'Effectif invalide').max(1_000_000),
  sites: optionalText(500),
  message: optionalText(2000),
  source: z.string().trim().max(50).optional().transform((v) => v || 'landing'),
  /** Pot de miel : champ masqué, rempli seulement par les robots. */
  website: z.string().optional(),
});

/** Supprime les prospects restés sans contact au-delà de la durée de conservation. */
const purgeStaleLeads = () =>
  prisma.employerLead.deleteMany({ where: { updatedAt: { lt: new Date(Date.now() - RETENTION_MS) } } });

const findLeads = (status: unknown) =>
  prisma.employerLead.findMany({
    where: typeof status === 'string' && status ? { status } : {},
    orderBy: { createdAt: 'desc' },
    take: LIST_LIMIT,
  });

// POST /api/employer-leads — public : demande d'un employeur depuis la landing.
// La réponse est identique dans tous les cas (créé, doublon, robot) et ne renvoie
// aucune donnée : rien n'indique si une demande existait déjà.
router.post(
  '/',
  leadLimiter,
  validateBody(leadSchema),
  asyncHandler(async (req, res) => {
    const { website, ...lead } = req.body as z.infer<typeof leadSchema>;
    const accepted = () => res.status(201).json({ ok: true });
    if (website) return accepted();

    await purgeStaleLeads();
    const duplicate = await prisma.employerLead.findFirst({
      where: {
        email: lead.email,
        company: { equals: lead.company, mode: 'insensitive' },
        createdAt: { gte: new Date(Date.now() - DUPLICATE_WINDOW_MS) },
      },
      select: { id: true },
    });
    if (duplicate) return accepted();

    // Lot N : un seul accusé de réception par adresse et par 24 h, quelle que soit l'entreprise
    // saisie — le formulaire public ne doit pas servir à faire écrire la plateforme en boucle
    // à une adresse qui n'a rien demandé.
    const alreadyAcknowledged = await prisma.employerLead.count({
      where: { email: lead.email, createdAt: { gte: new Date(Date.now() - DUPLICATE_WINDOW_MS) } },
    });
    const created = await prisma.employerLead.create({
      data: {
        company: lead.company,
        siret: lead.siret,
        contactName: lead.contact_name,
        email: lead.email,
        phone: lead.phone,
        employees: lead.employees,
        sites: lead.sites,
        message: lead.message,
        source: lead.source,
      },
    });

    if (alreadyAcknowledged === 0) {
      await sendEmail({
        to: created.email,
        subject: 'Votre demande BikeConciergerie entreprise',
        html: employerLeadConfirmationEmailHtml(),
      });
    }
    // Objet fixe : aucune saisie publique dans un en-tête d'email.
    if (env.leadsNotifyEmail) {
      await sendEmail({
        to: env.leadsNotifyEmail,
        subject: 'Nouveau prospect employeur',
        html: employerLeadTeamEmailHtml(created),
      });
    }
    accepted();
  }),
);

// GET /api/employer-leads?status= — admin : prospects, du plus récent au plus ancien.
router.get(
  '/',
  authenticate,
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    await purgeStaleLeads();
    res.json((await findLeads(req.query.status)).map(serializeEmployerLead));
  }),
);

// GET /api/employer-leads/export.csv?status= — admin : même liste, en CSV.
router.get(
  '/export.csv',
  authenticate,
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    await purgeStaleLeads();
    const leads = await findLeads(req.query.status);
    // Lot G (G5) : données personnelles de prospection sorties de la plateforme — tracé.
    await recordAudit({
      actorId: req.user!.id,
      action: 'lead.export',
      targetType: 'employer_lead',
      targetId: null,
      metadata: { count: leads.length, status: typeof req.query.status === 'string' ? req.query.status : null },
      ip: req.ip,
    });
    const csv = toCsv(leads, [
      { key: 'created_at', header: 'Reçu le', value: (l) => l.createdAt.toISOString() },
      { key: 'company', header: 'Entreprise', value: (l) => l.company },
      { key: 'siret', header: 'SIRET', value: (l) => l.siret },
      { key: 'contact_name', header: 'Contact', value: (l) => l.contactName },
      { key: 'email', header: 'Email', value: (l) => l.email },
      { key: 'phone', header: 'Téléphone', value: (l) => l.phone },
      { key: 'employees', header: 'Effectif', value: (l) => l.employees },
      { key: 'sites', header: 'Sites', value: (l) => l.sites },
      { key: 'message', header: 'Message', value: (l) => l.message },
      { key: 'status', header: 'Statut', value: (l) => l.status },
      { key: 'source', header: 'Source', value: (l) => l.source },
    ]);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="prospects-employeurs.csv"');
    res.send(csv);
  }),
);

// PATCH /api/employer-leads/:id — admin : suivi commercial, tracé au journal d'audit.
router.patch(
  '/:id',
  authenticate,
  requireRole('admin'),
  validateBody(z.object({ status: z.enum(LEAD_STATUSES) })),
  asyncHandler(async (req, res) => {
    const lead = await prisma.employerLead.findUnique({ where: { id: req.params.id } });
    if (!lead) throw new ApiError(404, 'Prospect introuvable');
    const updated = await prisma.employerLead.update({ where: { id: lead.id }, data: { status: req.body.status } });
    await recordAudit({
      actorId: req.user!.id,
      action: 'lead.status_change',
      targetType: 'employer_lead',
      targetId: lead.id,
      metadata: { from: lead.status, to: updated.status },
      ip: req.ip,
    });
    res.json(serializeEmployerLead(updated));
  }),
);

export default router;
