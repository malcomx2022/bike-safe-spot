import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { serializeHostInfo, serializeInsurance, eraseInsuranceCertificates } from './hostCompliance.js';
import { prisma } from './prisma.js';
import { hashPassword } from './auth/password.js';
import { revokeAllForUser } from './auth/refreshTokens.js';
import { deleteImage } from './storage.js';
import { deleteEvidence } from './evidence.js';
import { emitAvailabilityChanged } from './events.js';
import { recordAudit } from './audit.js';
import { logger } from './logger.js';
import { getStripe } from './stripe.js';
import { alertAdmins } from './adminAlerts.js';
import { orgSiteIds, PIN_KEY_HOLDER_ROLES, rotateSitePinKeys } from './access.js';

/** Reservation statuses that must be settled before an account can be erased. */
const OPEN_RESERVATION_STATUSES = ['pending', 'confirmed', 'in_progress'];
/** Pass encore facturés : à résilier avant l'effacement (B1). */
const OPEN_PASS_STATUSES = ['active', 'past_due'];

/** Texte mis à la place d'un contenu libre effacé, quand la colonne ne peut pas être vide. */
export const ERASED_TEXT = '[contenu supprimé]';

/** Nom public d'une fiche dont l'hôte a effacé son compte. */
export const CLOSED_SITE_NAME = 'Site fermé';

const DAY_MS = 86_400_000;
/** DSA art. 30 : identification d'un professionnel gardée 6 mois après la fin de la relation. */
export const KYC_RETENTION_DAYS = 183;
/** Pièces comptables (versements, commissions) : 10 ans (C. com. L123-22). */
export const ACCOUNTING_RETENTION_DAYS = 3653;


type SitePlan = { id: string; images: string[]; successorId: string | null; orgId: string | null };

/**
 * Sort des fiches d'un hôte qui efface son compte. Un site rattaché à une organisation dont un
 * autre membre `owner` (le plus ancien) a un compte actif lui est transféré : il reste en ligne.
 * Tout autre site est fermé et anonymisé — y compris quand l'organisation n'a plus qu'un
 * manager : nommer un owner reste une décision de l'organisation.
 */
async function planOwnedSites(userId: string): Promise<SitePlan[]> {
  const sites = await prisma.conciergeService.findMany({
    where: { ownerId: userId, deletedAt: null },
    select: { id: true, images: true, orgId: true },
  });
  const orgIds = [...new Set(sites.map((s) => s.orgId).filter((id): id is string => Boolean(id)))];
  const members = orgIds.length
    ? await prisma.organizationMember.findMany({
        where: {
          orgId: { in: orgIds },
          userId: { not: userId },
          role: 'owner',
          user: { isActive: true, deletedAt: null },
        },
        orderBy: { createdAt: 'asc' },
        select: { orgId: true, userId: true },
      })
    : [];
  const successorOf = (orgId: string) => members.find((m) => m.orgId === orgId)?.userId ?? null;
  return sites.map((s) => ({ id: s.id, images: s.images, orgId: s.orgId, successorId: s.orgId ? successorOf(s.orgId) : null }));
}

/** Une fiche fermée : plus rien de public (nom, adresse, coordonnées, photos, équipements). */
export function closedSiteData(now: Date) {
  return {
    name: CLOSED_SITE_NAME,
    description: null,
    address: '',
    city: '',
    postalCode: '',
    latitude: null,
    longitude: null,
    images: [],
    amenities: [],
    isActive: false,
    deletedAt: now,
    sanctionNoticeReason: null,
    suspensionReason: null,
    rejectionReason: null,
  };
}

/** Lot AD (S3) : décisions de modération et de sanction sur un site, rendues à son hôte. */
const SITE_DECISION_ACTIONS = [
  'concierge.approve',
  'concierge.reject',
  'concierge.sanction_notice',
  'concierge.suspend',
  'concierge.unsuspend',
];

/**
 * Lot AD (S3) : ce qu'une décision dit de la personne — motif, rôles avant et après. Les autres
 * clés (autres comptes, compteurs internes) ne sont pas rendues.
 */
function decisionDetails(metadata: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (metadata && typeof metadata === 'object') {
    for (const key of ['reason', 'from', 'to', 'role']) {
      const value = (metadata as Record<string, unknown>)[key];
      if (typeof value === 'string') out[key] = value;
    }
  }
  return out;
}

/**
 * Lot S : textes d'une fiche fermée ou supprimée restés au journal d'audit — nom et ville
 * (création, modification, approbation…) et motifs libres (rejet, capacité, sanctions). Les
 * actions et leurs dates restent ; les codes (`owner_account_deleted`) aussi.
 */
export function eraseSiteAuditText(siteIds: string[]) {
  return prisma.$executeRaw`
    UPDATE audit_logs
    SET metadata = CASE
        WHEN action IN ('concierge.reject', 'concierge.capacity_change', 'concierge.sanction_notice',
                        'concierge.suspend', 'concierge.unsuspend')
          THEN metadata - 'name' - 'city' - 'reason'
        ELSE metadata - 'name' - 'city'
      END
    WHERE target_type = 'concierge' AND action LIKE 'concierge.%'
      AND target_id = ANY(${siteIds}::text[])
      AND (metadata ? 'name' OR metadata ? 'city' OR metadata ? 'reason')
      AND action NOT IN ('concierge.transfer', 'concierge.close')`;
}

/**
 * Lot A — fermeture d'une fiche par son hôte (`DELETE /concierges/:id`) quand elle a un
 * historique : la ligne reste (réservations, commissions, pénalités, avis, grand-livre y
 * renvoient), anonymisée comme à l'effacement d'un hôte ; ses photos quittent le stockage et
 * son lien d'agenda est révoqué. Les routes publiques répondent ensuite 410.
 */
export async function closeSite(siteId: string): Promise<void> {
  const site = await prisma.conciergeService.findUniqueOrThrow({ where: { id: siteId }, select: { images: true } });
  await prisma.$transaction([
    prisma.conciergeService.update({
      where: { id: siteId },
      data: { ...closedSiteData(new Date()), calendarSecret: randomUUID() },
    }),
    eraseSiteAuditText([siteId]),
  ]);
  emitAvailabilityChanged(siteId);
  await deleteClosedSitePhotos([siteId], site.images);
}

/**
 * Supprime du stockage les photos des fiches fermées, après la transaction : une suppression
 * qui échoue est journalisée (la fiche, elle, ne les référence déjà plus) ; une photo encore
 * utilisée par une autre fiche est gardée.
 */
async function deleteClosedSitePhotos(closedIds: string[], urls: string[]): Promise<void> {
  const unique = [...new Set(urls)];
  if (unique.length === 0) return;
  const stillUsed = await prisma.conciergeService.findMany({
    where: { id: { notIn: closedIds }, images: { hasSome: unique } },
    select: { images: true },
  });
  const keep = new Set(stillUsed.flatMap((c) => c.images));
  for (const url of unique) {
    if (keep.has(url)) continue;
    try {
      await deleteImage(url);
    } catch (err) {
      logger.error('gdpr.photo_delete_failed', { error: String(err) });
    }
  }
}

/**
 * Everything we hold about one user, for the GDPR right of access (art. 15) and
 * portability (art. 20). Secrets are deliberately excluded: password hash, TOTP
 * secret, recovery codes and raw tokens are never part of an export.
 */
export async function exportUserData(userId: string) {
  const [user, profile, reservations, reviews, disputes, concierges, commissions, payouts, hostPenalties, pushSubs, memberships, passes, accessEntries] =
    await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          email: true,
          createdAt: true,
          emailVerifiedAt: true,
          totpEnabled: true,
          isActive: true,
          termsAcceptedAt: true,
          termsVersion: true,
          lastActiveAt: true,
          roles: { select: { role: true, createdAt: true } },
          notificationPrefs: { select: { type: true, channel: true, enabled: true } },
        },
      }),
      prisma.profile.findUnique({ where: { id: userId } }),
      prisma.reservation.findMany({
        where: { cyclistId: userId },
        orderBy: { createdAt: 'desc' },
        include: {
          concierge: { select: { name: true, address: true, city: true } },
          // P1-11 : tentatives de l'hôte pour joindre la personne (sans l'identité de l'hôte).
          noShowContacts: { select: { channel: true, note: true, createdAt: true } },
        },
      }),
      prisma.review.findMany({ where: { cyclistId: userId }, orderBy: { createdAt: 'desc' } }),
      prisma.dispute.findMany({ where: { cyclistId: userId }, orderBy: { createdAt: 'desc' } }),
      prisma.conciergeService.findMany({ where: { ownerId: userId } }),
      prisma.commission.findMany({ where: { ownerId: userId }, orderBy: { createdAt: 'desc' } }),
      prisma.payout.findMany({ where: { ownerId: userId }, orderBy: { createdAt: 'desc' } }),
      // Sans `waivedById` : l'identité de l'admin n'est pas une donnée de la personne.
      prisma.hostPenalty.findMany({
        where: { ownerId: userId },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          reservationId: true,
          amount: true,
          status: true,
          payoutId: true,
          offsetAmount: true,
          settledAt: true,
          waivedAt: true,
          waiveReason: true,
          createdAt: true,
          offsets: { select: { payoutId: true, amount: true, createdAt: true } },
        },
      }),
      prisma.pushSubscription.findMany({ where: { userId }, select: { createdAt: true } }),
      // Lot S : coordonnées de facturation de l'organisation (souvent nominatives pour un
      // indépendant) restituées à qui peut les voir — owner et billing.
      prisma.organizationMember.findMany({
        where: { userId },
        select: {
          role: true,
          createdAt: true,
          org: { select: { name: true, type: true, siret: true, vatNumber: true, billingEmail: true } },
        },
      }),
      prisma.pass.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        include: { plan: { select: { code: true, name: true } }, concierge: { select: { name: true } } },
      }),
      // Passages sur les sites (lot C2) : historique de déplacements, donnée personnelle.
      prisma.accessEntry.findMany({
        where: { pass: { userId } },
        orderBy: { occurredAt: 'desc' },
        select: { occurredAt: true, method: true, offline: true, passId: true, concierge: { select: { name: true } } },
      }),
    ]);

  if (!user) return null;
  // Lot B — invitations reçues à son adresse (l'invitant n'est pas restitué : donnée d'un tiers).
  const invitations = await prisma.organizationInvitation.findMany({
    where: { email: user.email.toLowerCase() },
    orderBy: { createdAt: 'desc' },
    select: {
      role: true,
      createdAt: true,
      expiresAt: true,
      acceptedAt: true,
      declinedAt: true,
      revokedAt: true,
      org: { select: { name: true, type: true } },
    },
  });
  // Lot AL : attestations d'assurance (sans le fichier) et signalements faits par la personne.
  const [insuranceCertificates, contentReports] = await Promise.all([
    prisma.insuranceCertificate.findMany({ where: { ownerId: userId }, orderBy: { createdAt: 'desc' } }),
    prisma.contentReport.findMany({
      where: { reporterId: userId },
      orderBy: { createdAt: 'desc' },
      select: { targetType: true, category: true, description: true, status: true, decision: true, createdAt: true, decidedAt: true },
    }),
  ]);
  // Lot N : images envoyées par la personne (référence publique et date).
  const uploadedImages = await prisma.uploadedImage.findMany({
    where: { uploaderId: userId },
    orderBy: { createdAt: 'desc' },
    select: { ref: true, createdAt: true },
  });
  // Lot W : changements de capacité et blocages saisis par la personne (motif compris), sur
  // ses sites ou sur un site d'organisation où elle a agi.
  const [capacityChanges, capacityBlocks] = await Promise.all([
    prisma.capacityAuditLog.findMany({
      where: { changedById: userId },
      orderBy: { createdAt: 'desc' },
      select: { oldCapacity: true, newCapacity: true, reason: true, createdAt: true, concierge: { select: { name: true } } },
    }),
    prisma.capacityBlock.findMany({
      where: { createdById: userId },
      orderBy: { startDate: 'desc' },
      select: { startDate: true, endDate: true, spots: true, reason: true, createdAt: true, concierge: { select: { name: true } } },
    }),
  ]);
  // Lot S : sessions (date, échéance, révocation, IP de création) — jamais le jeton ni son empreinte.
  const sessions = await prisma.refreshToken.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true, expiresAt: true, revokedAt: true, createdByIp: true },
  });
  // Lot S : journal d'audit de la personne — ses actions et connexions (avec l'IP), et les
  // tentatives de connexion faites sur son adresse. Les métadonnées ne sont pas restituées :
  // elles peuvent porter des données de tiers (motifs, autres comptes).
  const auditLog = await prisma.auditLog.findMany({
    // Lot X : et les verrouillages posés sur son adresse (`auth.account_locked` sans acteur, Lot W),
    // que l'effacement traite déjà.
    where: {
      OR: [
        { actorId: userId },
        { action: 'auth.login_failed', metadata: { path: ['email'], equals: user.email } },
        { action: 'auth.account_locked', actorId: null, metadata: { path: ['email'], equals: user.email } },
      ],
    },
    orderBy: { createdAt: 'desc' },
    select: { action: true, targetType: true, ip: true, createdAt: true, actorId: true },
  });

  // Lot AD (S3) : décisions prises **sur** la personne par un autre compte — suspension ou
  // changement de rôle de son compte, coupure de l'accès de ses pass, modération et sanctions de
  // ses sites, remise de ses pénalités, rôle ou retrait dans une organisation. L'effacement
  // traite déjà ces lignes ; l'export les rend avec leur motif, sans l'auteur ni son IP.
  const decisions = await prisma.auditLog.findMany({
    where: {
      // Une décision automatique n'a pas d'auteur : `NOT actorId = …` l'exclurait (NULL).
      AND: [{ OR: [{ actorId: null }, { actorId: { not: userId } }] }],
      OR: [
        { targetType: 'user', targetId: userId, action: { in: ['user.suspend', 'user.reactivate', 'user.role_change'] } },
        { targetType: 'pass', action: { in: ['access.revoke', 'access.restore'] }, targetId: { in: passes.map((p) => p.id) } },
        {
          targetType: 'concierge',
          action: { in: SITE_DECISION_ACTIONS },
          targetId: { in: concierges.map((c) => c.id) },
        },
        { targetType: 'host_penalty', action: 'penalty.waive', targetId: { in: hostPenalties.map((p) => p.id) } },
        {
          action: { in: ['organization.member_role_change', 'organization.member_remove'] },
          metadata: { path: ['user_id'], equals: userId },
        },
      ],
    },
    orderBy: { createdAt: 'desc' },
    select: { action: true, targetType: true, targetId: true, createdAt: true, metadata: true },
  });

  return {
    exported_at: new Date().toISOString(),
    account: {
      id: user.id,
      email: user.email,
      created_at: user.createdAt,
      email_verified_at: user.emailVerifiedAt,
      mfa_enabled: user.totpEnabled,
      is_active: user.isActive,
      terms_accepted_at: user.termsAcceptedAt,
      terms_version: user.termsVersion,
      last_active_at: user.lastActiveAt,
      roles: user.roles,
      notification_preferences: user.notificationPrefs,
      // Endpoints are omitted on purpose: they are device push credentials.
      push_devices: pushSubs.length,
    },
    profile,
    // Décision 2 : la clé de stockage de la photo d'un constat est interne ; sa présence suffit.
    reservations: reservations.map(({ noShowPhotoKey, ...r }) => ({ ...r, noShowPhoto: noShowPhotoKey != null })),
    reviews,
    disputes,
    // P1-15 : le secret du flux iCal ouvre l'agenda de la conciergerie à qui le détient —
    // c'est un identifiant d'accès, pas une donnée à restituer.
    concierges: concierges.map(({ calendarSecret: _calendarSecret, ...concierge }) => concierge),
    commissions,
    payouts,
    host_penalties: hostPenalties,
    organizations: memberships.map(({ org, ...m }) => ({
      ...m,
      org: ['owner', 'billing'].includes(m.role)
        ? org
        : { name: org.name, type: org.type },
    })),
    sessions,
    // Lot W : l'IP d'une tentative de connexion échouée sur son adresse est celle de qui a
    // essayé — peut-être un tiers ; elle n'est pas restituée (ses propres actions gardent la leur).
    audit_log: auditLog.map(({ actorId: _actorId, ...row }) =>
      row.action === 'auth.login_failed' || row.action === 'auth.account_locked' ? { ...row, ip: null } : row,
    ),
    decisions_about_me: decisions.map(({ metadata, ...row }) => ({ ...row, details: decisionDetails(metadata) })),
    capacity_changes: capacityChanges,
    capacity_blocks: capacityBlocks,
    // Lot S : comme `/organizations/invitations/mine`, organisation masquée tant que l'adresse
    // n'est pas vérifiée.
    organization_invitations: user.emailVerifiedAt
      ? invitations
      : invitations.map((i) => ({ ...i, org: { name: null, type: i.org.type } })),
    uploaded_images: uploadedImages,
    host_info: serializeHostInfo(profile),
    insurance_certificates: insuranceCertificates.map((c) => serializeInsurance(c)),
    content_reports: contentReports,
    passes,
    access_entries: accessEntries,
  };
}

export class AccountDeletionBlocked extends Error {}

/**
 * Right to erasure (art. 17) reconciled with the legal duty to keep accounting
 * records: the rows that carry money (reservations, commissions, payouts, ledger)
 * stay, but everything identifying is scrubbed and the account is neutralised.
 * The user row itself is kept because those records reference it.
 */
/**
 * Lot AH (S2) — le client Stripe créé pour les pass (`ensureCustomer`, `passes.ts`) porte le nom,
 * l'email et l'id de la personne. L'effacement vidait seulement `profiles.stripe_customer_id` :
 * ces données restaient chez Stripe, sans lien pour les retrouver. Le client est supprimé
 * (Stripe garde ses factures et paiements, pièces comptables) ; aucun pass n'est en cours ici
 * (effacement refusé sinon). Après l'effacement en base : une panne de Stripe n'annule pas
 * l'effacement, elle est tracée (`gdpr.stripe_customer_erase_failed`, id du client seul) et les
 * admins sont alertés pour le supprimer à la main.
 */
async function eraseStripeCustomer(userId: string, customerId: string): Promise<void> {
  const stripe = getStripe();
  if (!stripe) return;
  try {
    await stripe.customers.del(customerId);
  } catch (err) {
    // Déjà supprimé chez Stripe : rien à faire.
    if ((err as { code?: string }).code === 'resource_missing') return;
    logger.error('gdpr.stripe_customer_erase_failed', { error: err instanceof Error ? err.message : String(err) });
    await recordAudit({
      actorId: userId,
      action: 'gdpr.stripe_customer_erase_failed',
      targetType: 'user',
      targetId: userId,
      metadata: { customer_id: customerId },
    });
    await alertAdmins('Effacement RGPD : client Stripe à supprimer', [
      `Le client Stripe ${customerId} d'un compte effacé n'a pas pu être supprimé.`,
      'Supprimez-le dans le tableau de bord Stripe (Clients) : il porte encore le nom et l’email de la personne.',
    ]);
  }
}

export async function anonymizeUser(userId: string): Promise<void> {
  const openReservations = await prisma.reservation.count({
    where: { cyclistId: userId, status: { in: OPEN_RESERVATION_STATUSES } },
  });
  if (openReservations > 0) {
    throw new AccountDeletionBlocked(
      'Vous avez des réservations en cours. Terminez-les ou annulez-les avant de supprimer votre compte.',
    );
  }

  const ownedOpen = await prisma.reservation.count({
    where: { concierge: { ownerId: userId }, status: { in: OPEN_RESERVATION_STATUSES } },
  });
  if (ownedOpen > 0) {
    throw new AccountDeletionBlocked(
      'Des réservations sont en cours dans vos conciergeries. Attendez leur fin avant de supprimer votre compte.',
    );
  }

  const openPasses = await prisma.pass.count({ where: { userId, status: { in: OPEN_PASS_STATUSES } } });
  if (openPasses > 0) {
    throw new AccountDeletionBlocked('Vous avez un pass en cours. Résiliez-le avant de supprimer votre compte.');
  }

  const sitePlans = await planOwnedSites(userId);
  const closing = sitePlans.filter((p) => !p.successorId);
  // Lot K : organisations où la personne détenait la clé PIN des sites (lue avant la suppression
  // de ses appartenances) ; ces sites, et ceux repris par un autre owner, changent de clé.
  const keyHolderOrgIds = (
    await prisma.organizationMember.findMany({
      where: { userId, role: { in: PIN_KEY_HOLDER_ROLES } },
      select: { orgId: true },
    })
  ).map((m) => m.orgId);
  // Fermer un site couperait l'accès des cyclistes qui y ont un pass payé.
  if (closing.length > 0) {
    const sitePasses = await prisma.pass.count({
      where: { conciergeId: { in: closing.map((p) => p.id) }, status: { in: OPEN_PASS_STATUSES } },
    });
    if (sitePasses > 0) {
      throw new AccountDeletionBlocked(
        'Des cyclistes ont un pass en cours sur vos conciergeries. Attendez leur fin avant de supprimer votre compte.',
      );
    }
  }

  // Lot F : l'effacement retire le compte Stripe de l'hôte — ce qui lui reste dû ne pourrait
  // plus jamais être viré. On attend le versement (commissions dues, lots non versés).
  const owedToOwner = await prisma.commission.count({
    where: { ownerId: userId, status: { in: ['pending', 'on_hold'] }, ownerPayoutAmount: { gt: 0 } },
  });
  const openPayouts = await prisma.payout.count({
    where: { ownerId: userId, status: { in: ['pending', 'processing', 'failed'] } },
  });
  if (owedToOwner + openPayouts > 0) {
    throw new AccountDeletionBlocked(
      'Des revenus vous sont encore dus : attendez leur versement (compte de versement configuré) avant de supprimer votre compte.',
    );
  }

  // Lot F : un dépassement impayé reste une dette ; effacé, le cycliste ne recevrait plus ses
  // relances et elle deviendrait irrécouvrable (RGPD art. 17.3.e, comme une pénalité d'hôte).
  const unpaidOverstays = await prisma.reservation.count({
    where: { cyclistId: userId, overstayStatus: 'pending' },
  });
  if (unpaidOverstays > 0) {
    throw new AccountDeletionBlocked(
      'Un dépassement reste à régler (page Paiements) : réglez-le avant de supprimer votre compte.',
    );
  }

  // Effacer le compte efface le motif des litiges : on ne le fait pas sous un arbitrage en cours.
  const openDisputes = await prisma.dispute.count({
    where: { status: 'open', OR: [{ cyclistId: userId }, { reservation: { concierge: { ownerId: userId } } }] },
  });
  if (openDisputes > 0) {
    throw new AccountDeletionBlocked('Un litige est en cours. Attendez sa clôture avant de supprimer votre compte.');
  }

  // Lot N : une organisation garde toujours un owner (`assertNotLastOwner`) ; l'effacement de
  // son dernier owner la laissait sans personne pour nommer, retirer ou suspendre, alors que
  // d'autres membres gardaient l'accès à ses sites.
  const ownedOrgs = await prisma.organizationMember.findMany({ where: { userId, role: 'owner' }, select: { orgId: true } });
  for (const { orgId } of ownedOrgs) {
    const [otherOwners, otherMembers] = await Promise.all([
      prisma.organizationMember.count({
        where: { orgId, role: 'owner', userId: { not: userId }, user: { isActive: true, deletedAt: null } },
      }),
      prisma.organizationMember.count({ where: { orgId, userId: { not: userId } } }),
    ]);
    if (otherOwners === 0 && otherMembers > 0) {
      throw new AccountDeletionBlocked(
        'Vous êtes le dernier owner d’une organisation qui a d’autres membres : nommez un autre owner avant de supprimer votre compte.',
      );
    }
  }

  // Lot S : organisations dont la personne est le seul membre — plus personne pour les gérer.
  // Leur email de facturation (souvent nominatif) part avec elle ; SIRET et TVA aussi, sauf si
  // une facture a été émise (ils identifient l'acheteur pendant la durée comptable).
  const soloOrgs = await prisma.organization.findMany({
    where: { members: { some: { userId }, every: { userId } } },
    select: { id: true, _count: { select: { invoices: { where: { number: { not: null } } } } } },
  });

  const disputeIds = (await prisma.dispute.findMany({ where: { cyclistId: userId }, select: { id: true } })).map((d) => d.id);
  // Décision 2 : photos des constats de non-présentation de la personne (aucun litige ouvert
  // ici, sinon l'effacement est refusé plus haut) — supprimées du stockage privé.
  const noShowPhotos = await prisma.reservation.findMany({
    where: { cyclistId: userId, noShowPhotoKey: { not: null } },
    select: { noShowPhotoKey: true },
  });

  // Identité légale d'un hôte (DSA, comptabilité) : gardée à part, en accès restreint, avant
  // d'être effacée du compte. Un cycliste n'a rien à y laisser.
  const [profile, hostRecords] = await Promise.all([
    prisma.profile.findUnique({ where: { id: userId } }),
    prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, _count: { select: { concierges: true, commissions: true, payouts: true, hostPenalties: true } } },
    }),
  ]);
  const wasHost = hostRecords ? Object.values(hostRecords._count).some((n) => n > 0) : false;
  const now = new Date();

  // An unusable random password: the row must stay referenceable, never usable.
  const deadPassword = await hashPassword(`${randomUUID()}${randomUUID()}Aa1`);

  await prisma.$transaction([
    prisma.pushSubscription.deleteMany({ where: { userId } }),
    prisma.notificationPreference.deleteMany({ where: { userId } }),
    prisma.mfaRecoveryCode.deleteMany({ where: { userId } }),
    prisma.passwordResetToken.deleteMany({ where: { userId } }),
    prisma.emailVerificationToken.deleteMany({ where: { userId } }),
    // Lot B — sessions : déjà révoquées, mais chaque ligne garde l'IP de sa création.
    prisma.refreshToken.deleteMany({ where: { userId } }),
    // Lot B — invitations à une organisation adressées à son email (en attente ou non).
    prisma.organizationInvitation.deleteMany({ where: { email: (hostRecords?.email ?? '').toLowerCase() } }),
    // Appartenances B2B : aucune valeur comptable, l'organisation garde ses autres membres.
    prisma.organizationMember.deleteMany({ where: { userId } }),
    ...soloOrgs.map((o) =>
      prisma.organization.update({
        where: { id: o.id },
        data: {
          billingEmail: null,
          status: 'suspended',
          ...(o._count.invoices === 0 ? { siret: null, vatNumber: null } : {}),
        },
      }),
    ),
    // Lot X : une organisation qui garde d'autres membres gardait l'adresse personnelle de la
    // personne comme email de facturation ; ses owners/billing en saisiront une autre.
    ...(hostRecords?.email
      ? [
          prisma.organization.updateMany({
            where: { billingEmail: { equals: hostRecords.email, mode: 'insensitive' } },
            data: { billingEmail: null },
          }),
        ]
      : []),
    // Historique des passages : aucune valeur comptable, effacé avec le compte (lot C2).
    prisma.accessEntry.deleteMany({ where: { pass: { userId } } }),
    // Reviews carry free text written by the user: unlink rather than keep it attributed.
    prisma.review.deleteMany({ where: { cyclistId: userId } }),
    // P1-15 — textes libres rédigés par ou sur la personne : la réservation et le litige
    // restent (montants, dates), leur contenu personnel non.
    prisma.reservation.updateMany({ where: { cyclistId: userId }, data: { specialRequests: null } }),
    prisma.reservation.updateMany({
      where: { cyclistId: userId, noShowPhotoKey: { not: null } },
      data: { noShowPhotoKey: null },
    }),
    // Motif d'annulation saisi par l'hôte à propos de la personne (le code `no_show` reste).
    prisma.reservation.updateMany({
      where: { cyclistId: userId, cancellationReason: { not: null }, NOT: { cancellationReason: 'no_show' } },
      data: { cancellationReason: ERASED_TEXT },
    }),
    // P1-11 : notes de l'hôte sur ses tentatives de joindre la personne.
    prisma.noShowContact.updateMany({
      where: { reservation: { cyclistId: userId }, note: { not: null } },
      data: { note: null },
    }),
    prisma.$executeRaw`
      UPDATE audit_logs SET metadata = metadata - 'reason' - 'note'
      WHERE target_type = 'reservation'
        AND action IN ('reservation.owner_cancel', 'reservation.no_show', 'overstay.waive', 'overstay.refund', 'payment.refund')
        AND target_id IN (SELECT id::text FROM reservations WHERE cyclist_id = ${userId}::uuid)`,
    prisma.dispute.updateMany({ where: { cyclistId: userId }, data: { reason: ERASED_TEXT } }),
    prisma.dispute.updateMany({
      where: { cyclistId: userId, resolution: { not: null } },
      data: { resolution: ERASED_TEXT },
    }),
    // P1-15 — journal d'audit : les lignes restent (qui a fait quoi, quand), sans l'adresse IP
    // ni l'email de la personne ; les décisions sur ses litiges perdent leur texte libre.
    // Seule exception au caractère « ajout seul » du journal.
    prisma.$executeRaw`
      UPDATE audit_logs SET ip = NULL, metadata = metadata - 'email'
      WHERE actor_id = ${userId}::uuid OR target_id = ${userId}`,
    // Lot S : tentatives de connexion faites sur son adresse sans être rattachées au compte
    // (adresse inconnue à l'époque, verrouillage d'une adresse inconnue).
    prisma.$executeRaw`
      UPDATE audit_logs SET ip = NULL, metadata = metadata - 'email'
      WHERE action IN ('auth.login_failed', 'auth.account_locked') AND actor_id IS NULL
        AND metadata->>'email' = ${(hostRecords?.email ?? '').toLowerCase()}`,
    prisma.$executeRaw`
      UPDATE audit_logs SET metadata = metadata - 'resolution' - 'reason'
      WHERE target_type = 'dispute' AND target_id = ANY(${disputeIds}::text[])`,
    // Lot N : motifs libres écrits à propos de la personne — suspension ou réactivation de son
    // compte, coupure ou rétablissement de l'accès de ses pass. L'action et sa date restent.
    prisma.$executeRaw`
      UPDATE audit_logs SET metadata = metadata - 'reason'
      WHERE target_type = 'user' AND target_id = ${userId}
        AND action IN ('user.suspend', 'user.reactivate')`,
    prisma.$executeRaw`
      UPDATE audit_logs SET metadata = metadata - 'reason'
      WHERE target_type = 'pass' AND action IN ('access.revoke', 'access.restore')
        AND target_id IN (SELECT id::text FROM passes WHERE user_id = ${userId}::uuid)`,
    // Lot N : un hôte — motifs des sanctions visant ses sites et des remises de ses pénalités.
    prisma.$executeRaw`
      UPDATE audit_logs SET metadata = metadata - 'reason'
      WHERE target_type = 'concierge'
        AND action IN ('concierge.sanction_notice', 'concierge.suspend', 'concierge.unsuspend')
        AND target_id IN (SELECT id::text FROM concierge_services WHERE owner_id = ${userId}::uuid)`,
    prisma.$executeRaw`
      UPDATE audit_logs SET metadata = metadata - 'reason'
      WHERE target_type = 'host_penalty' AND action = 'penalty.waive'
        AND target_id IN (SELECT id::text FROM host_penalties WHERE owner_id = ${userId}::uuid)`,
    // Lot S : le même motif de remise, gardé sur la pénalité elle-même (servi aux admins).
    prisma.hostPenalty.updateMany({
      where: { ownerId: userId, waiveReason: { not: null } },
      data: { waiveReason: ERASED_TEXT },
    }),
    // Lot S : motifs de rejet et de changement de capacité de ses sites (les sanctions sont
    // traitées juste au-dessus) ; nom et ville des sites fermés.
    prisma.$executeRaw`
      UPDATE audit_logs SET metadata = metadata - 'reason'
      WHERE target_type = 'concierge' AND action IN ('concierge.reject', 'concierge.capacity_change')
        AND target_id IN (SELECT id::text FROM concierge_services WHERE owner_id = ${userId}::uuid)`,
    eraseSiteAuditText(closing.map((p) => p.id)),
    // Lot W : motifs saisis par la personne sur la capacité et les blocages — y compris sur un
    // site repris par un autre membre, dont le flux iCal publiait encore le motif du blocage.
    prisma.capacityAuditLog.updateMany({ where: { changedById: userId, reason: { not: null } }, data: { reason: null } }),
    prisma.capacityBlock.updateMany({ where: { createdById: userId, reason: { not: null } }, data: { reason: null } }),
    // Lot N : le lien vers ses images envoyées (les images d'une fiche fermée sont supprimées
    // plus bas, les autres par la purge des images orphelines).
    prisma.uploadedImage.updateMany({ where: { uploaderId: userId }, data: { uploaderId: null } }),
    ...(wasHost && hostRecords
      ? [
          prisma.erasedAccountArchive.upsert({
            where: { userId },
            create: {
              userId,
              email: hostRecords.email,
              fullName: profile?.fullName ?? null,
              taxData: profile?.hostStatus ? (serializeHostInfo(profile) as Prisma.InputJsonValue) : Prisma.DbNull,
              phone: profile?.phone ?? null,
              stripeAccountId: profile?.stripeAccountId ?? null,
              erasedAt: now,
              kycRetainUntil: new Date(now.getTime() + KYC_RETENTION_DAYS * DAY_MS),
              accountingRetainUntil: new Date(now.getTime() + ACCOUNTING_RETENTION_DAYS * DAY_MS),
            },
            update: {},
          }),
        ]
      : []),
    // Sites d'une organisation : repris par un autre membre, ils restent en ligne. Le lien
    // d'agenda que l'hôte détenait est révoqué ; sa comptabilité passée reste à son nom.
    ...sitePlans
      .filter((p) => p.successorId)
      .flatMap((p) => [
        prisma.userRole.upsert({
          where: { userId_role: { userId: p.successorId!, role: 'owner' } },
          create: { userId: p.successorId!, role: 'owner' },
          update: {},
        }),
        // Lot S : les motifs de sanction visaient l'ancien hôte ; l'état de la sanction reste.
        prisma.conciergeService.update({
          where: { id: p.id },
          data: { ownerId: p.successorId!, calendarSecret: randomUUID(), sanctionNoticeReason: null, suspensionReason: null },
        }),
      ]),
    // Toute autre fiche est fermée : plus rien de public (nom, adresse, coordonnées, photos,
    // équipements) ni de motif de sanction (§ 7.3). La ligne reste : réservations, avis,
    // commissions et grand-livre y renvoient.
    prisma.conciergeService.updateMany({
      where: { id: { in: closing.map((p) => p.id) } },
      data: closedSiteData(now),
    }),
    // Lien d'agenda révoqué un à un (chaque site a son propre secret).
    ...closing.map((p) => prisma.conciergeService.update({ where: { id: p.id }, data: { calendarSecret: randomUUID() } })),
    prisma.profile.update({
      where: { id: userId },
      data: {
        email: `deleted-${userId}@anonymized.invalid`,
        fullName: 'Compte supprimé',
        phone: null,
        stripeAccountId: null,
        stripeCustomerId: null,
        payoutsEnabled: false,
        // Lot AL : qualité et données fiscales (archivées ci-dessus pour un hôte, DAC7).
        hostStatus: null,
        legalName: null,
        siret: null,
        vatNumber: null,
        birthDate: null,
        taxAddress: null,
        taxId: null,
        hostInfoUpdatedAt: null,
      },
    }),
    // Lot AL : signalements faits par la personne — texte et lien retirés, la décision reste.
    prisma.contentReport.updateMany({
      where: { OR: [{ reporterId: userId }, { reporterEmail: (hostRecords?.email ?? '').toLowerCase() }] },
      data: { reporterId: null, reporterEmail: null, description: '' },
    }),
    prisma.user.update({
      where: { id: userId },
      data: {
        email: `deleted-${userId}@anonymized.invalid`,
        passwordHash: deadPassword,
        isActive: false,
        totpEnabled: false,
        totpSecret: null,
        lastTotpStep: null,
        emailVerifiedAt: null,
        inactivityNoticeAt: null,
        deletedAt: new Date(),
      },
    }),
  ]);

  await revokeAllForUser(userId);
  if (profile?.stripeCustomerId) await eraseStripeCustomer(userId, profile.stripeCustomerId);

  const rotated = [...(await orgSiteIds(keyHolderOrgIds)), ...sitePlans.filter((p) => p.successorId).map((p) => p.id)];
  if (rotated.length > 0) await rotateSitePinKeys(rotated, 'account_erased', userId);

  for (const p of sitePlans) {
    emitAvailabilityChanged(p.id);
    if (p.successorId) {
      await recordAudit({
        actorId: userId,
        action: 'concierge.transfer',
        targetType: 'concierge',
        targetId: p.id,
        metadata: { reason: 'owner_account_deleted', to_user_id: p.successorId, org_id: p.orgId },
      });
    }
  }
  for (const p of closing) {
    await recordAudit({
      actorId: userId,
      action: 'concierge.close',
      targetType: 'concierge',
      targetId: p.id,
      metadata: { reason: 'owner_account_deleted', photos: p.images.length },
    });
  }
  await deleteClosedSitePhotos(
    closing.map((p) => p.id),
    closing.flatMap((p) => p.images),
  );
  for (const r of noShowPhotos) {
    // Best-effort : la ligne ne la référence plus ; un fichier resté orphelin ne sert plus.
    await deleteEvidence(r.noShowPhotoKey!).catch((err) =>
      logger.error('gdpr.no_show_photo_delete_failed', { error: String(err) }),
    );
  }
  // Lot AL (D1) : attestations d'assurance — fichiers privés et lignes.
  await eraseInsuranceCertificates(userId).catch((err) =>
    logger.error('gdpr.insurance_erase_failed', { error: String(err) }),
  );
}
