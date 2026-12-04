import { randomUUID } from 'node:crypto';
import { prisma } from './prisma.js';
import { hashPassword } from './auth/password.js';
import { revokeAllForUser } from './auth/refreshTokens.js';

/** Reservation statuses that must be settled before an account can be erased. */
const OPEN_RESERVATION_STATUSES = ['pending', 'confirmed', 'in_progress'];
/** Pass encore facturés : à résilier avant l'effacement (B1). */
const OPEN_PASS_STATUSES = ['active', 'past_due'];

/** Texte mis à la place d'un contenu libre effacé, quand la colonne ne peut pas être vide. */
export const ERASED_TEXT = '[contenu supprimé]';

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
      prisma.organizationMember.findMany({
        where: { userId },
        select: { role: true, createdAt: true, org: { select: { name: true, type: true } } },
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
      roles: user.roles,
      notification_preferences: user.notificationPrefs,
      // Endpoints are omitted on purpose: they are device push credentials.
      push_devices: pushSubs.length,
    },
    profile,
    reservations,
    reviews,
    disputes,
    // P1-15 : le secret du flux iCal ouvre l'agenda de la conciergerie à qui le détient —
    // c'est un identifiant d'accès, pas une donnée à restituer.
    concierges: concierges.map(({ calendarSecret: _calendarSecret, ...concierge }) => concierge),
    commissions,
    payouts,
    host_penalties: hostPenalties,
    organizations: memberships,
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

  // Effacer le compte efface le motif des litiges : on ne le fait pas sous un arbitrage en cours.
  const openDisputes = await prisma.dispute.count({
    where: { status: 'open', OR: [{ cyclistId: userId }, { reservation: { concierge: { ownerId: userId } } }] },
  });
  if (openDisputes > 0) {
    throw new AccountDeletionBlocked('Un litige est en cours. Attendez sa clôture avant de supprimer votre compte.');
  }

  const disputeIds = (await prisma.dispute.findMany({ where: { cyclistId: userId }, select: { id: true } })).map((d) => d.id);

  // An unusable random password: the row must stay referenceable, never usable.
  const deadPassword = await hashPassword(`${randomUUID()}${randomUUID()}Aa1`);

  await prisma.$transaction([
    prisma.pushSubscription.deleteMany({ where: { userId } }),
    prisma.notificationPreference.deleteMany({ where: { userId } }),
    prisma.mfaRecoveryCode.deleteMany({ where: { userId } }),
    prisma.passwordResetToken.deleteMany({ where: { userId } }),
    prisma.emailVerificationToken.deleteMany({ where: { userId } }),
    // Appartenances B2B : aucune valeur comptable, l'organisation garde ses autres membres.
    prisma.organizationMember.deleteMany({ where: { userId } }),
    // Historique des passages : aucune valeur comptable, effacé avec le compte (lot C2).
    prisma.accessEntry.deleteMany({ where: { pass: { userId } } }),
    // Reviews carry free text written by the user: unlink rather than keep it attributed.
    prisma.review.deleteMany({ where: { cyclistId: userId } }),
    // P1-15 — textes libres rédigés par ou sur la personne : la réservation et le litige
    // restent (montants, dates), leur contenu personnel non.
    prisma.reservation.updateMany({ where: { cyclistId: userId }, data: { specialRequests: null } }),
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
        AND action IN ('reservation.owner_cancel', 'reservation.no_show', 'overstay.waive', 'overstay.refund')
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
    prisma.$executeRaw`
      UPDATE audit_logs SET metadata = metadata - 'resolution' - 'reason'
      WHERE target_type = 'dispute' AND target_id = ANY(${disputeIds}::text[])`,
    // Owner listings must stop being bookable.
    // Motifs de procédure ou de suspension (§ 7.3) : textes libres sur la personne.
    prisma.conciergeService.updateMany({
      where: { ownerId: userId },
      data: { isActive: false, sanctionNoticeReason: null, suspensionReason: null },
    }),
    prisma.profile.update({
      where: { id: userId },
      data: {
        email: `deleted-${userId}@anonymized.invalid`,
        fullName: 'Compte supprimé',
        phone: null,
        stripeAccountId: null,
        stripeCustomerId: null,
        payoutsEnabled: false,
      },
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
        deletedAt: new Date(),
      },
    }),
  ]);

  await revokeAllForUser(userId);
}
