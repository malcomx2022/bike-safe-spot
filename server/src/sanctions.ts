import { prisma } from './prisma.js';
import { ApiError } from './http.js';
import { env } from './env.js';
import { acceptedSanctions } from './terms.js';
import { sendEmail, sanctionEmailHtml } from './email.js';
import { logger } from './logger.js';

/**
 * Annulations répétées par l'hôte (DECISIONS_JURIDIQUES § 7.3).
 *
 * On compte, par site et sur 90 jours glissants, les annulations par l'hôte de réservations
 * payées, c'est-à-dire les pénalités nées (`host_penalties`), hors pénalités remises (force
 * majeure reconnue). À 2 : avertissement automatique. À 3 et plus : le site est **signalé** ;
 * seul un admin peut ouvrir la procédure (observations sous 7 jours) puis suspendre les
 * nouvelles réservations du site 30 jours, par décision motivée. Rien n'est automatique au-delà
 * de l'avertissement (RGPD art. 22, P2B art. 4). Aucune mesure si l'hôte n'a pas accepté les
 * CGU qui la prévoient (§ 7.0).
 */

const DAY_MS = 86_400_000;
export const CANCELLATION_WINDOW_DAYS = 90;
export const CANCELLATION_WARNING_AT = 2;
export const CANCELLATION_PROCEDURE_AT = 3;
export const OBSERVATION_DAYS = 7;
export const SUSPENSION_DAYS = 30;
/** Récidive : une suspension déjà prononcée dans les 12 derniers mois. */
export const RECIDIVISM_DAYS = 365;

/** Annulations comptées d'un site sur la fenêtre glissante. */
export async function countHostCancellations(conciergeId: string, now: Date = new Date()): Promise<number> {
  return prisma.hostPenalty.count({
    where: {
      status: { not: 'waived' },
      createdAt: { gte: new Date(now.getTime() - CANCELLATION_WINDOW_DAYS * DAY_MS) },
      reservation: { conciergeId },
    },
  });
}

/** Le site est-il suspendu (nouvelles réservations et nouveaux pass refusés) ? */
export function isSuspended(site: { suspendedUntil: Date | null }, now: Date = new Date()): boolean {
  return Boolean(site.suspendedUntil && site.suspendedUntil > now);
}

/**
 * Site fermé par l'effacement du compte de son hôte (`gdpr.ts`) : 410, distinct d'un site
 * hors ligne (404) — la fiche ne reviendra pas. À tester avant `isActive`.
 */
export function assertSiteNotClosed(site: { deletedAt: Date | null }) {
  if (site.deletedAt) throw new ApiError(410, 'Ce site a fermé');
}

/** Refuse une nouvelle réservation ou un nouveau pass sur un site suspendu. */
export function assertSiteBookable(site: { suspendedUntil: Date | null }, now: Date = new Date()) {
  if (isSuspended(site, now)) {
    throw new ApiError(409, 'Cette conciergerie ne prend pas de nouvelle réservation pour le moment');
  }
}

/**
 * Après une nouvelle pénalité (hors transaction, best-effort) : avertit l'hôte quand le site
 * atteint le seuil d'avertissement ; au-delà, il est seulement signalé aux admins (liste
 * `GET /admin/sanctions`).
 */
export async function afterHostCancellation(conciergeId: string, now: Date = new Date()): Promise<void> {
  try {
    const site = await prisma.conciergeService.findUnique({
      where: { id: conciergeId },
      include: { owner: { include: { profile: true } } },
    });
    if (!site || !acceptedSanctions(site.owner.termsVersion)) return;
    const count = await countHostCancellations(conciergeId, now);
    if (count !== CANCELLATION_WARNING_AT) return;
    await sendEmail({
      to: site.owner.profile?.email ?? site.owner.email,
      subject: `Avertissement — annulations répétées (${site.name})`,
      html: sanctionEmailHtml({
        kind: 'warning',
        ownerName: site.owner.profile?.fullName ?? '',
        conciergeName: site.name,
        count,
        windowDays: CANCELLATION_WINDOW_DAYS,
        url: `${env.appUrl}/owner/concierges`,
      }),
    });
  } catch (err) {
    logger.warn('sanctions.warning_failed', { concierge_id: conciergeId, error: String(err) });
  }
}

/** Dernière suspension prononcée sur un site dans la fenêtre de récidive (audit). */
export async function lastSuspension(conciergeId: string, now: Date = new Date()) {
  return prisma.auditLog.findFirst({
    where: {
      action: 'concierge.suspend',
      targetId: conciergeId,
      createdAt: { gte: new Date(now.getTime() - RECIDIVISM_DAYS * DAY_MS) },
    },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
}
