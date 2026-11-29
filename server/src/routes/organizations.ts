import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma.js';
import { ApiError, asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/authorize.js';
import { validateBody } from '../middleware/validate.js';
import { ORG_ROLES, requireOrgRole, type OrgRole } from '../middleware/orgRole.js';
import { serializeConcierge, serializeOrganization } from '../serializers.js';
import { recordAudit } from '../audit.js';

/**
 * Organisations B2B (lot B2). Le rôle d'un utilisateur dans une organisation vit dans
 * `organization_members` et est relu en base à chaque requête (`requireOrgRole`), jamais
 * dans le token. Les routes `/:id/*` répondent 404 à un non-membre.
 */
const router = Router();

const optionalText = (max: number) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v), z.string().trim().max(max).nullable().optional());

const createSchema = z.object({
  name: z.string().trim().min(2, 'Nom requis').max(200),
  type: z.enum(['operator', 'employer']),
  siret: z
    .preprocess(
      (v) => (typeof v === 'string' ? v.replace(/\s/g, '') || null : v),
      z.string().regex(/^\d{14}$/, 'Le SIRET compte 14 chiffres').nullable(),
    )
    .optional(),
  vat_number: optionalText(32),
  billing_email: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
    z.string().trim().toLowerCase().email('Email de facturation invalide').max(254).nullable().optional(),
  ),
});

// POST /api/organizations — tout compte connecté ; le créateur en devient `owner`.
// L'organisation naît `pending` : un admin la valide.
router.post(
  '/',
  authenticate,
  validateBody(createSchema),
  asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof createSchema>;
    const org = await prisma.$transaction(async (tx) => {
      const created = await tx.organization.create({
        data: {
          name: body.name,
          type: body.type,
          siret: body.siret ?? null,
          vatNumber: body.vat_number ?? null,
          billingEmail: body.billing_email ?? null,
        },
      });
      await tx.organizationMember.create({ data: { orgId: created.id, userId: req.user!.id, role: 'owner' } });
      return created;
    });
    await recordAudit({
      actorId: req.user!.id,
      action: 'organization.create',
      targetType: 'organization',
      targetId: org.id,
      metadata: { type: org.type, name: org.name },
      ip: req.ip,
    });
    res.status(201).json({ ...serializeOrganization(org), role: 'owner' });
  }),
);

// GET /api/organizations/me — les organisations du compte appelant, avec son rôle.
router.get(
  '/me',
  authenticate,
  asyncHandler(async (req, res) => {
    const memberships = await prisma.organizationMember.findMany({
      where: { userId: req.user!.id },
      include: { org: true },
      orderBy: { createdAt: 'asc' },
    });
    res.json(memberships.map((m) => ({ ...serializeOrganization(m.org), role: m.role })));
  }),
);

// GET /api/organizations?status= — admin : file de validation et annuaire.
router.get(
  '/',
  authenticate,
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const orgs = await prisma.organization.findMany({
      where: status ? { status } : {},
      include: { _count: { select: { members: true, sites: true } } },
      orderBy: { createdAt: 'desc' },
      // ponytail: liste bornée sans pagination, à paginer au-delà de quelques centaines.
      take: 500,
    });
    res.json(
      orgs.map((o) => ({ ...serializeOrganization(o), member_count: o._count.members, site_count: o._count.sites })),
    );
  }),
);

// PATCH /api/organizations/:id/status — admin : valider (active) ou suspendre.
router.patch(
  '/:id/status',
  authenticate,
  requireRole('admin'),
  validateBody(z.object({ status: z.enum(['active', 'suspended']) })),
  asyncHandler(async (req, res) => {
    const existing = await prisma.organization.findUnique({ where: { id: req.params.id } });
    if (!existing) throw new ApiError(404, 'Organisation introuvable');
    const org = await prisma.organization.update({ where: { id: existing.id }, data: { status: req.body.status } });
    await recordAudit({
      actorId: req.user!.id,
      action: 'organization.status_change',
      targetType: 'organization',
      targetId: org.id,
      metadata: { from: existing.status, to: org.status },
      ip: req.ip,
    });
    res.json(serializeOrganization(org));
  }),
);

// GET /api/organizations/:id — tout membre.
router.get(
  '/:id',
  authenticate,
  requireOrgRole(),
  asyncHandler(async (_req, res) => {
    const { org, role } = res.locals.membership;
    res.json({ ...serializeOrganization(org), role });
  }),
);

// GET /api/organizations/:id/members — owner / manager.
router.get(
  '/:id/members',
  authenticate,
  requireOrgRole('owner', 'manager'),
  asyncHandler(async (req, res) => {
    const members = await prisma.organizationMember.findMany({
      where: { orgId: req.params.id },
      include: { user: { include: { profile: true } } },
      orderBy: { createdAt: 'asc' },
    });
    res.json(
      members.map((m) => ({
        user_id: m.userId,
        email: m.user.profile?.email ?? m.user.email,
        full_name: m.user.profile?.fullName ?? null,
        role: m.role,
        created_at: m.createdAt,
      })),
    );
  }),
);

const roleSchema = z.enum(ORG_ROLES);

// POST /api/organizations/:id/members — owner / manager. Seul un owner nomme un owner.
router.post(
  '/:id/members',
  authenticate,
  requireOrgRole('owner', 'manager'),
  validateBody(z.object({ email: z.string().trim().toLowerCase().email(), role: roleSchema })),
  asyncHandler(async (req, res) => {
    const me = res.locals.membership as { role: OrgRole };
    const role = req.body.role as OrgRole;
    if (role === 'owner' && me.role !== 'owner') {
      throw new ApiError(403, 'Seul un owner peut nommer un owner');
    }
    // ponytail: ajout d'un compte existant par email ; les invitations par jeton (comptes à
    // créer, salariés) arrivent avec le portail employeur (B4).
    const user = await prisma.user.findUnique({ where: { email: req.body.email } });
    if (!user || !user.isActive || user.deletedAt) throw new ApiError(404, 'Aucun compte actif avec cet email');
    const exists = await prisma.organizationMember.findUnique({
      where: { orgId_userId: { orgId: req.params.id, userId: user.id } },
    });
    if (exists) throw new ApiError(409, 'Ce compte est déjà membre de l’organisation');

    const member = await prisma.organizationMember.create({ data: { orgId: req.params.id, userId: user.id, role } });
    await recordAudit({
      actorId: req.user!.id,
      action: 'organization.member_add',
      targetType: 'organization',
      targetId: req.params.id,
      metadata: { user_id: user.id, role },
      ip: req.ip,
    });
    res.status(201).json({ user_id: member.userId, role: member.role, created_at: member.createdAt });
  }),
);

/** Une organisation garde toujours au moins un owner. */
async function assertNotLastOwner(orgId: string, userId: string) {
  const owners = await prisma.organizationMember.count({ where: { orgId, role: 'owner' } });
  const target = await prisma.organizationMember.findUnique({ where: { orgId_userId: { orgId, userId } } });
  if (target?.role === 'owner' && owners <= 1) {
    throw new ApiError(400, 'L’organisation doit garder au moins un owner');
  }
}

// PATCH /api/organizations/:id/members/:userId — owner seulement, jamais sur soi-même.
router.patch(
  '/:id/members/:userId',
  authenticate,
  requireOrgRole('owner'),
  validateBody(z.object({ role: roleSchema })),
  asyncHandler(async (req, res) => {
    const { id: orgId, userId } = req.params;
    if (userId === req.user!.id) throw new ApiError(400, 'Vous ne pouvez pas changer votre propre rôle');
    const target = await prisma.organizationMember.findUnique({ where: { orgId_userId: { orgId, userId } } });
    if (!target) throw new ApiError(404, 'Membre introuvable');
    if (req.body.role !== 'owner') await assertNotLastOwner(orgId, userId);

    const updated = await prisma.organizationMember.update({ where: { id: target.id }, data: { role: req.body.role } });
    await recordAudit({
      actorId: req.user!.id,
      action: 'organization.member_role_change',
      targetType: 'organization',
      targetId: orgId,
      metadata: { user_id: userId, from: target.role, to: updated.role },
      ip: req.ip,
    });
    res.json({ user_id: updated.userId, role: updated.role });
  }),
);

// DELETE /api/organizations/:id/members/:userId — owner / manager (un manager ne retire
// pas un owner) ; chacun peut quitter l'organisation, sauf le dernier owner.
router.delete(
  '/:id/members/:userId',
  authenticate,
  requireOrgRole(),
  asyncHandler(async (req, res) => {
    const me = res.locals.membership as { role: OrgRole };
    const { id: orgId, userId } = req.params;
    const self = userId === req.user!.id;
    if (!self && !['owner', 'manager'].includes(me.role)) throw new ApiError(403, 'Rôle insuffisant dans cette organisation');
    const target = await prisma.organizationMember.findUnique({ where: { orgId_userId: { orgId, userId } } });
    if (!target) throw new ApiError(404, 'Membre introuvable');
    if (!self && target.role === 'owner' && me.role !== 'owner') {
      throw new ApiError(403, 'Seul un owner peut retirer un owner');
    }
    await assertNotLastOwner(orgId, userId);

    await prisma.organizationMember.delete({ where: { id: target.id } });
    await recordAudit({
      actorId: req.user!.id,
      action: 'organization.member_remove',
      targetType: 'organization',
      targetId: orgId,
      metadata: { user_id: userId, role: target.role },
      ip: req.ip,
    });
    res.status(204).end();
  }),
);

// GET /api/organizations/:id/sites — tout membre : les sites rattachés à l'organisation.
router.get(
  '/:id/sites',
  authenticate,
  requireOrgRole(),
  asyncHandler(async (req, res) => {
    const sites = await prisma.conciergeService.findMany({
      where: { orgId: req.params.id },
      orderBy: { name: 'asc' },
    });
    res.json(sites.map(serializeConcierge));
  }),
);

// POST /api/organizations/:id/sites — owner / manager rattachent un site dont ils sont
// eux-mêmes propriétaires (l'admin rattache par la console en C1).
router.post(
  '/:id/sites',
  authenticate,
  requireOrgRole('owner', 'manager'),
  validateBody(z.object({ concierge_id: z.string().uuid() })),
  asyncHandler(async (req, res) => {
    const site = await prisma.conciergeService.findUnique({ where: { id: req.body.concierge_id } });
    if (!site || site.ownerId !== req.user!.id) throw new ApiError(404, 'Conciergerie introuvable');
    if (site.orgId && site.orgId !== req.params.id) {
      throw new ApiError(409, 'Cette conciergerie est déjà rattachée à une autre organisation');
    }
    const updated = await prisma.conciergeService.update({ where: { id: site.id }, data: { orgId: req.params.id } });
    await recordAudit({
      actorId: req.user!.id,
      action: 'organization.site_attach',
      targetType: 'organization',
      targetId: req.params.id,
      metadata: { concierge_id: site.id },
      ip: req.ip,
    });
    res.status(201).json(serializeConcierge(updated));
  }),
);

// DELETE /api/organizations/:id/sites/:conciergeId — owner / manager.
router.delete(
  '/:id/sites/:conciergeId',
  authenticate,
  requireOrgRole('owner', 'manager'),
  asyncHandler(async (req, res) => {
    const site = await prisma.conciergeService.findUnique({ where: { id: req.params.conciergeId } });
    if (!site || site.orgId !== req.params.id) throw new ApiError(404, 'Site introuvable dans cette organisation');
    await prisma.conciergeService.update({ where: { id: site.id }, data: { orgId: null } });
    await recordAudit({
      actorId: req.user!.id,
      action: 'organization.site_detach',
      targetType: 'organization',
      targetId: req.params.id,
      metadata: { concierge_id: site.id },
      ip: req.ip,
    });
    res.status(204).end();
  }),
);

export default router;
