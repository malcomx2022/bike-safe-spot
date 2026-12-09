import { prisma } from './prisma.js';
import { env } from './env.js';
import { sendEmail, inactivityNoticeEmailHtml } from './email.js';
import { anonymizeUser, AccountDeletionBlocked } from './gdpr.js';
import { recordAudit } from './audit.js';
import { logger } from './logger.js';

/**
 * Lot AK (décision D5) — comptes inactifs. Un compte sans connexion ni reprise de session depuis
 * `INACTIVE_ACCOUNT_RETENTION_DAYS` (3 ans par défaut, pratique CNIL) est effacé par
 * `anonymizeUser`, comme s'il l'avait demandé : mêmes refus (réservation, pass, litige en cours,
 * revenus à verser, dépassement impayé), mêmes pièces comptables conservées. Un email
 * l'annonce `INACTIVITY_NOTICE_DAYS` jours avant ; toute activité entre-temps l'annule.
 */
const DAY_MS = 86_400_000;
export const INACTIVITY_NOTICE_DAYS = 30;
/** Une écriture d'activité au plus par heure et par compte (chaque rafraîchissement l'appelle). */
export const ACTIVITY_WRITE_INTERVAL_MS = 3_600_000;
/** Comptes traités au plus par passage et par étape : un passage reste court, le suivant reprend. */
export const INACTIVITY_BATCH = 200;

/**
 * Note l'activité d'un compte (connexion, inscription, rafraîchissement de session) et retire un
 * avertissement en cours. Passage conditionnel : une écriture par heure au plus. Ne casse jamais
 * la connexion : une erreur est seulement journalisée.
 */
export async function markActive(userId: string, now: Date = new Date()): Promise<void> {
  try {
    await prisma.user.updateMany({
      where: {
        id: userId,
        deletedAt: null,
        OR: [
          { lastActiveAt: { lt: new Date(now.getTime() - ACTIVITY_WRITE_INTERVAL_MS) } },
          { inactivityNoticeAt: { not: null } },
        ],
      },
      data: { lastActiveAt: now, inactivityNoticeAt: null },
    });
  } catch (err) {
    logger.warn('inactivity.mark_failed', { error: err instanceof Error ? err.message : String(err) });
  }
}

export interface InactivityResult {
  inactive_accounts_notified: number;
  inactive_accounts_erased: number;
  /** Effacement refusé (réservation, pass, dette…) : le compte reste, il sera relu au passage suivant. */
  inactive_accounts_kept: number;
}

/** Comptes visés : jamais un admin (provisionné hors bande), jamais un compte déjà effacé. */
const eligible = { deletedAt: null, roles: { none: { role: 'admin' as const } } };

export async function processInactiveAccounts(
  now: Date = new Date(),
  days: number = env.inactiveAccountRetentionDays,
): Promise<InactivityResult> {
  const result: InactivityResult = { inactive_accounts_notified: 0, inactive_accounts_erased: 0, inactive_accounts_kept: 0 };
  if (days <= 0) return result;
  const eraseCutoff = new Date(now.getTime() - days * DAY_MS);
  const noticeCutoff = new Date(eraseCutoff.getTime() + INACTIVITY_NOTICE_DAYS * DAY_MS);

  // 1. Avertissement, une fois. La date n'est posée que si l'email est parti (Lot E) : sans
  //    email, aucun effacement — le passage suivant réessaie.
  const toNotify = await prisma.user.findMany({
    where: { ...eligible, lastActiveAt: { lt: noticeCutoff }, inactivityNoticeAt: null },
    select: { id: true, email: true, lastActiveAt: true, profile: { select: { fullName: true } } },
    orderBy: { lastActiveAt: 'asc' },
    take: INACTIVITY_BATCH,
  });
  for (const user of toNotify) {
    const eraseOn = new Date(Math.max(user.lastActiveAt.getTime() + days * DAY_MS, now.getTime() + INACTIVITY_NOTICE_DAYS * DAY_MS));
    const sent = await sendEmail({
      to: user.email,
      subject: 'Votre compte BikeConciergerie va être supprimé',
      html: inactivityNoticeEmailHtml({
        customerName: user.profile?.fullName ?? '',
        loginUrl: `${env.appUrl.replace(/\/$/, '')}/auth`,
        eraseOn: eraseOn.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Paris' }),
        inactiveYears: Math.max(1, Math.round((days - INACTIVITY_NOTICE_DAYS) / 365)),
      }),
    });
    if (!sent) continue;
    // Conditionnel : une connexion arrivée pendant l'envoi garde le compte (pas d'avertissement posé).
    const marked = await prisma.user.updateMany({
      where: { id: user.id, lastActiveAt: user.lastActiveAt, inactivityNoticeAt: null, deletedAt: null },
      data: { inactivityNoticeAt: now },
    });
    result.inactive_accounts_notified += marked.count;
  }

  // 2. Effacement : inactif depuis la durée fixée ET averti depuis 30 jours au moins.
  const toErase = await prisma.user.findMany({
    where: {
      ...eligible,
      lastActiveAt: { lt: eraseCutoff },
      inactivityNoticeAt: { lte: new Date(now.getTime() - INACTIVITY_NOTICE_DAYS * DAY_MS) },
    },
    select: { id: true },
    orderBy: { lastActiveAt: 'asc' },
    take: INACTIVITY_BATCH,
  });
  for (const { id } of toErase) {
    // Une pénalité d'hôte encore due est une dette : on ne l'efface pas en silence (§ 7.2).
    const owed = await prisma.hostPenalty.count({ where: { ownerId: id, status: 'pending' } });
    if (owed > 0) {
      result.inactive_accounts_kept += 1;
      continue;
    }
    try {
      await anonymizeUser(id);
    } catch (err) {
      if (err instanceof AccountDeletionBlocked) {
        result.inactive_accounts_kept += 1;
        continue;
      }
      logger.error('inactivity.erase_failed', { user_id: id, error: err instanceof Error ? err.message : String(err) });
      continue;
    }
    await recordAudit({
      actorId: null,
      action: 'user.inactive_erase',
      targetType: 'user',
      targetId: id,
      metadata: { inactive_days: days },
    });
    result.inactive_accounts_erased += 1;
  }
  return result;
}
