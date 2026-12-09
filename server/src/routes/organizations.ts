import { orgSiteIds, PIN_KEY_HOLDER_ROLES, rotateSitePinKeys } from '../access.js';
import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../prisma.js';
import { ApiError, asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/authorize.js';
import { validateBody } from '../middleware/validate.js';
import { ORG_ROLES, requireOrgRole, type OrgRole } from '../middleware/orgRole.js';
import { serializeConcierge, serializeOrganization, serializeOrganizationForMember } from '../serializers.js';
import { recordAudit } from '../audit.js';
import { sendEmail, organizationInvitationEmailHtml } from '../email.js';
import { env } from '../env.js';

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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Lot B — l'invitation d'un compte : adressée à **son** email, et ce compte a vérifié cette
 * adresse (sinon quiconque s'inscrirait avec l'email d'un autre accepterait à sa place).
 * Toute autre invitation répond 404, comme une invitation inexistante.
 */
async function loadMyInvitation(invitationId: string, userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, emailVerifiedAt: true } });
  const invitation = UUID.test(invitationId)
    ? await prisma.organizationInvitation.findUnique({ where: { id: invitationId }, include: { org: true } })
    : null;
  if (!user || !invitation || invitation.email !== user.email.toLowerCase()) {
    throw new ApiError(404, 'Invitation introuvable');
  }
  if (!user.emailVerifiedAt) {
    throw new ApiError(403, 'Vérifiez d’abord votre adresse email (lien reçu à l’inscription, ou depuis votre profil)');
  }
  if (invitation.acceptedAt || invitation.declinedAt || invitation.revokedAt || invitation.expiresAt <= new Date()) {
    throw new ApiError(410, 'Cette invitation n’est plus valable');
  }
  return invitation;
}

/**
 * Lot AD (S1) : une invitation ne vaut que tant que son auteur peut encore la faire — membre
 * de l'organisation avec un rôle qui invite ce rôle (owner pour un owner, owner ou manager
 * sinon), compte actif et non effacé. Sans cela, un manager sur le départ invitait sa seconde
 * adresse, était retiré, puis acceptait : il retrouvait son rôle et la nouvelle clé PIN.
 */
type InviterCheck = Pick<Prisma.TransactionClient, 'organizationMember'>;
async function inviterStillEntitled(
  db: InviterCheck,
  invitation: { orgId: string; role: string; invitedById: string | null },
): Promise<boolean> {
  if (!invitation.invitedById) return false;
  const inviter = await db.organizationMember.findUnique({
    where: { orgId_userId: { orgId: invitation.orgId, userId: invitation.invitedById } },
    select: { role: true, user: { select: { isActive: true, deletedAt: true } } },
  });
  if (!inviter || !inviter.user.isActive || inviter.user.deletedAt) return false;
  return invitation.role === 'owner' ? inviter.role === 'owner' : ['owner', 'manager'].includes(inviter.role);
}

/**
 * Lot AD (S1) : retire les invitations encore ouvertes qu'un membre ne pourrait plus envoyer
 * (retiré, parti, ou rôle abaissé) — dans la transaction qui change son rôle ou le retire.
 */
async function revokeInvitationsSentBy(tx: Prisma.TransactionClient, orgId: string, userId: string, newRole: string | null) {
  const roles = newRole === 'owner' ? [] : newRole === 'manager' ? ['owner'] : null;
  return tx.organizationInvitation.updateMany({
    where: {
      orgId,
      invitedById: userId,
      acceptedAt: null,
      declinedAt: null,
      revokedAt: null,
      ...(roles ? { role: { in: roles } } : {}),
    },
    data: { revokedAt: new Date() },
  });
}

// GET /api/organizations/invitations/mine — invitations en attente adressées à mon email.
router.get(
  '/invitations/mine',
  authenticate,
  asyncHandler(async (req, res) => {
    const user = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { email: true, emailVerifiedAt: true } });
    if (!user) throw new ApiError(404, 'Utilisateur introuvable');
    const invitations = await prisma.organizationInvitation.findMany({
      where: { email: user.email.toLowerCase(), ...openInvitation(new Date()), org: { status: { not: 'suspended' } } },
      include: { org: { select: { name: true, type: true } } },
      orderBy: { createdAt: 'desc' },
    });
    // Lot AD : une invitation dont l'auteur n'en a plus le droit n'est plus proposée.
    const valid: typeof invitations = [];
    for (const i of invitations) if (await inviterStillEntitled(prisma, i)) valid.push(i);
    // Lot S : tant que l'adresse n'est pas vérifiée, le compte peut appartenir à quelqu'un qui
    // s'est inscrit avec l'email d'un autre : le nom de l'organisation qui invite reste masqué.
    const verified = user.emailVerifiedAt != null;
    res.json({
      email_verified: verified,
      invitations: valid.map((i) => ({
        id: i.id,
        org_name: verified ? i.org.name : null,
        org_type: i.org.type,
        role: i.role,
        created_at: i.createdAt,
        expires_at: i.expiresAt,
      })),
    });
  }),
);

// POST /api/organizations/invitations/:invitationId/accept — l'invité·e rejoint l'organisation.
router.post(
  '/invitations/:invitationId/accept',
  authenticate,
  asyncHandler(async (req, res) => {
    const invitation = await loadMyInvitation(req.params.invitationId, req.user!.id);
    if (invitation.org.status === 'suspended') throw new ApiError(403, 'Organisation suspendue');
    const member = await prisma.$transaction(async (tx) => {
      // Lot AD (S1) : même verrou que le retrait d'un membre (`lockMemberKeepingOwner`) — un
      // auteur retiré en même temps ne laisse pas passer son invitation.
      await tx.$queryRaw`SELECT id FROM organizations WHERE id = ${invitation.orgId}::uuid FOR UPDATE`;
      if (!(await inviterStillEntitled(tx, invitation))) {
        await tx.organizationInvitation.updateMany({
          where: { id: invitation.id, acceptedAt: null, declinedAt: null, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        return null;
      }
      // Prise atomique : deux clics (ou un retrait simultané) n'en font passer qu'un. Lot N : le
      // contrôle « déjà membre » suit la prise (même transaction, annulée s'il échoue) — fait
      // avant, le second clic voyait parfois le membre déjà créé et recevait 409 au lieu de 410.
      const claim = await tx.organizationInvitation.updateMany({
        where: { id: invitation.id, acceptedAt: null, declinedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
        data: { acceptedAt: new Date() },
      });
      if (claim.count === 0) throw new ApiError(410, 'Cette invitation n’est plus valable');
      const already = await tx.organizationMember.findUnique({
        where: { orgId_userId: { orgId: invitation.orgId, userId: req.user!.id } },
      });
      if (already) throw new ApiError(409, 'Vous êtes déjà membre de cette organisation');
      return tx.organizationMember.create({
        data: { orgId: invitation.orgId, userId: req.user!.id, role: invitation.role },
      });
    });
    if (!member) throw new ApiError(410, 'Cette invitation n’est plus valable');
    await recordAudit({
      actorId: req.user!.id,
      action: 'organization.member_add',
      targetType: 'organization',
      targetId: invitation.orgId,
      metadata: { user_id: req.user!.id, role: member.role, invitation_id: invitation.id },
      ip: req.ip,
    });
    res.status(201).json(serializeOrganizationForMember(invitation.org, member.role));
  }),
);

// POST /api/organizations/invitations/:invitationId/decline — l'invité·e refuse.
router.post(
  '/invitations/:invitationId/decline',
  authenticate,
  asyncHandler(async (req, res) => {
    const invitation = await loadMyInvitation(req.params.invitationId, req.user!.id);
    const claim = await prisma.organizationInvitation.updateMany({
      where: { id: invitation.id, acceptedAt: null, declinedAt: null, revokedAt: null },
      data: { declinedAt: new Date() },
    });
    if (claim.count === 0) throw new ApiError(410, 'Cette invitation n’est plus valable');
    await recordAudit({
      actorId: req.user!.id,
      action: 'organization.invitation_decline',
      targetType: 'organization',
      targetId: invitation.orgId,
      metadata: { invitation_id: invitation.id },
      ip: req.ip,
    });
    res.status(204).end();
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
    res.json(memberships.map((m) => serializeOrganizationForMember(m.org, m.role)));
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
    // Lot AD (S2) : tout le personnel perd l'accès ; la clé PIN de ses sites change. À la levée,
    // chacun recharge le paquet de la nouvelle version.
    if (org.status === 'suspended' && existing.status !== 'suspended') {
      await rotateSitePinKeys(await orgSiteIds([org.id]), 'organization_suspended', req.user!.id);
    }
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
    res.json(serializeOrganizationForMember(org, role));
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

/** Lot B — durée de validité d'une invitation, et plafond des invitations ouvertes. */
export const INVITATION_TTL_DAYS = 14;
export const MAX_OPEN_INVITATIONS = 50;
/** Lot X : invitations (donc emails) par adresse, toutes organisations, et par organisation, sur 24 h. */
export const INVITATIONS_PER_ADDRESS_PER_DAY = 3;
export const INVITATIONS_PER_ORG_PER_DAY = 50;

/** Une invitation encore ouverte : ni acceptée, ni refusée, ni retirée, ni expirée. */
const openInvitation = (now: Date) => ({
  acceptedAt: null,
  declinedAt: null,
  revokedAt: null,
  expiresAt: { gt: now },
});

type InvitationRow = { id: string; email: string; role: string; createdAt: Date; expiresAt: Date };
const serializeInvitation = (i: InvitationRow) => ({
  id: i.id,
  email: i.email,
  role: i.role,
  created_at: i.createdAt,
  expires_at: i.expiresAt,
});

// POST /api/organizations/:id/invitations — owner / manager invitent une adresse email.
// Lot B : plus d'ajout direct d'un compte. La réponse est la même que l'adresse ait un
// compte ou non (aucune énumération, aucun nom révélé) ; la personne accepte depuis son
// compte. Seul un owner invite un owner ; une organisation non validée n'invite personne
// (le formulaire servirait sinon à envoyer des emails à n'importe qui).
router.post(
  '/:id/invitations',
  authenticate,
  requireOrgRole('owner', 'manager'),
  validateBody(z.object({ email: z.string().trim().toLowerCase().email().max(254), role: roleSchema })),
  asyncHandler(async (req, res) => {
    const { org, role: myRole } = res.locals.membership as { org: { id: string; name: string; status: string }; role: OrgRole };
    const role = req.body.role as OrgRole;
    const email = req.body.email as string;
    if (role === 'owner' && myRole !== 'owner') throw new ApiError(403, 'Seul un owner peut nommer un owner');
    if (org.status !== 'active') {
      throw new ApiError(403, 'L’organisation doit être validée avant d’inviter des membres');
    }
    // Déjà membre : l'invitant voit déjà la liste des membres, rien n'est révélé.
    const member = await prisma.organizationMember.findFirst({ where: { orgId: org.id, user: { email } } });
    if (member) throw new ApiError(409, 'Cette personne est déjà membre de l’organisation');

    const now = new Date();
    const invitation = await prisma.$transaction(async (tx) => {
      // Une invitation expirée (jamais close) ne bloque pas la suivante.
      await tx.organizationInvitation.updateMany({
        where: { orgId: org.id, email, acceptedAt: null, declinedAt: null, revokedAt: null, expiresAt: { lte: now } },
        data: { revokedAt: now },
      });
      const open = await tx.organizationInvitation.count({ where: { orgId: org.id, ...openInvitation(now) } });
      if (open >= MAX_OPEN_INVITATIONS) {
        throw new ApiError(409, `Trop d’invitations en attente (${MAX_OPEN_INVITATIONS}) : retirez-en avant d’en envoyer d’autres`);
      }
      const pending = await tx.organizationInvitation.findFirst({ where: { orgId: org.id, email, ...openInvitation(now) } });
      if (pending) throw new ApiError(409, 'Une invitation est déjà en attente pour cette adresse');
      // Lot X : chaque invitation envoie un email. Retirer puis ré-inviter (ou inviter depuis
      // plusieurs organisations) en faisait un relais d'emails vers une même adresse : nombre
      // d'invitations par adresse (toutes organisations) et par organisation, sur 24 h glissantes.
      const since = new Date(now.getTime() - 24 * 3600 * 1000);
      const [toAddress, fromOrg] = await Promise.all([
        tx.organizationInvitation.count({ where: { email, createdAt: { gt: since } } }),
        tx.organizationInvitation.count({ where: { orgId: org.id, createdAt: { gt: since } } }),
      ]);
      if (toAddress >= INVITATIONS_PER_ADDRESS_PER_DAY || fromOrg >= INVITATIONS_PER_ORG_PER_DAY) {
        throw new ApiError(429, 'Trop d’invitations envoyées récemment : réessayez demain');
      }
      return tx.organizationInvitation.create({
        data: {
          orgId: org.id,
          email,
          role,
          invitedById: req.user!.id,
          expiresAt: new Date(now.getTime() + INVITATION_TTL_DAYS * 24 * 3600 * 1000),
        },
      });
    });

    await sendEmail({
      to: email,
      subject: 'Invitation à rejoindre une organisation sur BikeConciergerie',
      html: organizationInvitationEmailHtml({
        orgName: org.name,
        role,
        expiresAt: invitation.expiresAt,
        url: `${env.appUrl.replace(/\/$/, '')}/profile#invitations`,
      }),
    });
    // L'adresse invitée n'entre pas dans le journal (donnée d'un tiers, peut-être sans compte).
    await recordAudit({
      actorId: req.user!.id,
      action: 'organization.invitation_send',
      targetType: 'organization',
      targetId: org.id,
      metadata: { invitation_id: invitation.id, role },
      ip: req.ip,
    });
    res.status(201).json(serializeInvitation(invitation));
  }),
);

// GET /api/organizations/:id/invitations — owner / manager : invitations en attente.
router.get(
  '/:id/invitations',
  authenticate,
  requireOrgRole('owner', 'manager'),
  asyncHandler(async (req, res) => {
    const invitations = await prisma.organizationInvitation.findMany({
      where: { orgId: req.params.id, ...openInvitation(new Date()) },
      orderBy: { createdAt: 'asc' },
    });
    res.json(invitations.map(serializeInvitation));
  }),
);

// DELETE /api/organizations/:id/invitations/:invitationId — owner / manager retirent une
// invitation en attente (un manager ne retire pas l'invitation d'un owner).
router.delete(
  '/:id/invitations/:invitationId',
  authenticate,
  requireOrgRole('owner', 'manager'),
  asyncHandler(async (req, res) => {
    const me = res.locals.membership as { role: OrgRole };
    const now = new Date();
    const invitation = UUID.test(req.params.invitationId)
      ? await prisma.organizationInvitation.findFirst({
          where: { id: req.params.invitationId, orgId: req.params.id, ...openInvitation(now) },
        })
      : null;
    if (!invitation) throw new ApiError(404, 'Invitation introuvable');
    if (invitation.role === 'owner' && me.role !== 'owner') {
      throw new ApiError(403, 'Seul un owner peut retirer l’invitation d’un owner');
    }
    await prisma.organizationInvitation.updateMany({
      where: { id: invitation.id, acceptedAt: null, declinedAt: null, revokedAt: null },
      data: { revokedAt: now },
    });
    await recordAudit({
      actorId: req.user!.id,
      action: 'organization.invitation_revoke',
      targetType: 'organization',
      targetId: req.params.id,
      metadata: { invitation_id: invitation.id, role: invitation.role },
      ip: req.ip,
    });
    res.status(204).end();
  }),
);

/**
 * Une organisation garde toujours au moins un owner **actif**.
 * Lot X : vérifié dans la transaction qui retire ou rétrograde, sous le verrou de la ligne de
 * l'organisation. Deux owners qui se retiraient l'un l'autre en même temps comptaient chacun
 * deux owners et passaient tous les deux. Un owner suspendu ou effacé ne compte pas : il ne peut
 * plus rien gérer. Relit la cible sous verrou et la renvoie (null : plus membre).
 */
async function lockMemberKeepingOwner(tx: Prisma.TransactionClient, orgId: string, userId: string) {
  await tx.$queryRaw`SELECT id FROM organizations WHERE id = ${orgId}::uuid FOR UPDATE`;
  const target = await tx.organizationMember.findUnique({ where: { orgId_userId: { orgId, userId } } });
  if (target?.role === 'owner') {
    const others = await tx.organizationMember.count({
      where: { orgId, role: 'owner', userId: { not: userId }, user: { isActive: true, deletedAt: null } },
    });
    if (others === 0) throw new ApiError(400, 'L’organisation doit garder au moins un owner actif');
  }
  return target;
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
    const { target, updated } = await prisma.$transaction(async (tx) => {
      const target =
        req.body.role !== 'owner'
          ? await lockMemberKeepingOwner(tx, orgId, userId)
          : await tx.organizationMember.findUnique({ where: { orgId_userId: { orgId, userId } } });
      if (!target) throw new ApiError(404, 'Membre introuvable');
      const updated = await tx.organizationMember.update({ where: { id: target.id }, data: { role: req.body.role } });
      await revokeInvitationsSentBy(tx, orgId, userId, updated.role);
      return { target, updated };
    });
    await recordAudit({
      actorId: req.user!.id,
      action: 'organization.member_role_change',
      targetType: 'organization',
      targetId: orgId,
      metadata: { user_id: userId, from: target.role, to: updated.role },
      ip: req.ip,
    });
    // Lot K : un rôle qui ne contrôle plus les entrées (ex. `billing`) garde la clé PIN reçue :
    // elle change pour tous les sites de l'organisation.
    if (PIN_KEY_HOLDER_ROLES.includes(target.role) && !PIN_KEY_HOLDER_ROLES.includes(updated.role)) {
      await rotateSitePinKeys(await orgSiteIds([orgId]), 'member_role_changed', req.user!.id);
    }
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

    // Lot N : les sites dont le membre est l'hôte quittent l'organisation avec lui ; sans cela,
    // son équipe gardait la main (contrôle d'accès, statistiques, détachement) sur les sites
    // d'une personne qui n'en fait plus partie.
    const ownSites = await prisma.$transaction(async (tx) => {
      // Lot X : garde du dernier owner sous verrou ; la cible relue n'a pas pu changer de rôle.
      const locked = await lockMemberKeepingOwner(tx, orgId, userId);
      if (!locked) throw new ApiError(404, 'Membre introuvable');
      if (!self && locked.role === 'owner' && me.role !== 'owner') {
        throw new ApiError(403, 'Seul un owner peut retirer un owner');
      }
      target.role = locked.role;
      await tx.organizationMember.delete({ where: { id: locked.id } });
      await revokeInvitationsSentBy(tx, orgId, userId, null);
      const sites = await tx.conciergeService.findMany({ where: { orgId, ownerId: userId }, select: { id: true } });
      if (sites.length > 0) {
        await tx.conciergeService.updateMany({ where: { id: { in: sites.map((x) => x.id) } }, data: { orgId: null } });
      }
      return sites.map((x) => x.id);
    });
    await recordAudit({
      actorId: req.user!.id,
      action: 'organization.member_remove',
      targetType: 'organization',
      targetId: orgId,
      metadata: { user_id: userId, role: target.role, detached_sites: ownSites },
      ip: req.ip,
    });
    for (const siteId of ownSites) {
      await recordAudit({
        actorId: req.user!.id,
        action: 'organization.site_detach',
        targetType: 'organization',
        targetId: orgId,
        metadata: { concierge_id: siteId, reason: 'member_left' },
        ip: req.ip,
      });
    }
    // Lot K : départ (retrait ou départ volontaire) d'un membre qui détenait la clé PIN des sites ;
    // Lot N : les sites détachés changent aussi de clé (le personnel restant la connaissait).
    const holder = PIN_KEY_HOLDER_ROLES.includes(target.role);
    const rotateIds = [...(holder ? await orgSiteIds([orgId]) : []), ...ownSites];
    if (rotateIds.length > 0) {
      await rotateSitePinKeys(rotateIds, holder ? 'member_removed' : 'site_detached', req.user!.id);
    }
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
    // Lot K : le personnel de l'organisation n'a plus accès au site ; sa clé PIN change.
    await rotateSitePinKeys([site.id], 'site_detached', req.user!.id);
    res.status(204).end();
  }),
);

export default router;
