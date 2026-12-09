import type { Prisma, CommissionSetting } from '@prisma/client';
import { prisma } from './prisma.js';
import { env } from './env.js';
import { sendEmail, hostTermsNoticeEmailHtml } from './email.js';
import { logger } from './logger.js';
import { getScheduledPenalty, PENALTY_KEYS, SCHEDULED_PENALTY_KEY } from './platformSettings.js';

/**
 * Lot AL (D3) — préavis aux hôtes (règlement P2B 2019/1150, art. 3) : toute modification des
 * conditions faites aux hôtes qui leur est défavorable (hausse de la commission, du forfait, du
 * barème de pénalité) est annoncée par email et ne prend effet que `HOST_NOTICE_DAYS` jours plus
 * tard au moins. Une baisse s'applique tout de suite.
 */
export const HOST_NOTICE_DAYS = 15;
const DAY_MS = 86_400_000;

export const noticeDeadline = (now: Date = new Date()) => new Date(now.getTime() + HOST_NOTICE_DAYS * DAY_MS);

type Db = Prisma.TransactionClient | typeof prisma;

/**
 * Version de la commission en vigueur à `now` : la dernière prise d'effet passée, hors versions
 * annulées. Une hausse programmée n'est donc jamais appliquée avant sa date, quel que soit l'état
 * du drapeau `is_active` (tenu à jour par `promoteDueHostTerms`).
 */
export function inForceCommission(now: Date = new Date(), db: Db = prisma): Promise<CommissionSetting | null> {
  return db.commissionSetting.findFirst({
    where: { cancelledAt: null, effectiveFrom: { lte: now } },
    orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
  });
}

/** Une hausse programmée encore à venir (la plus proche), ou null. */
export function scheduledCommission(now: Date = new Date(), db: Db = prisma): Promise<CommissionSetting | null> {
  return db.commissionSetting.findFirst({
    where: { cancelledAt: null, effectiveFrom: { gt: now } },
    orderBy: [{ effectiveFrom: 'asc' }, { createdAt: 'asc' }],
  });
}

/**
 * Tâche des rappels : un barème de pénalité programmé et échu devient le barème courant ; le
 * drapeau `is_active` des versions de commission suit la version en vigueur. `getSettings` et
 * `commissionTerms` appliquent déjà ce qui est échu : ce passage ne fait que ranger.
 */
export async function promoteDueHostTerms(now: Date = new Date()): Promise<{ host_terms_promoted: number }> {
  let promoted = 0;
  const penalty = await getScheduledPenalty();
  if (penalty && new Date(penalty.effective_from) <= now) {
    await prisma.$transaction(async (tx) => {
      for (const key of PENALTY_KEYS) {
        await tx.platformSetting.upsert({ where: { key }, create: { key, value: penalty[key] }, update: { value: penalty[key] } });
      }
      await tx.platformSetting.deleteMany({ where: { key: SCHEDULED_PENALTY_KEY } });
    });
    promoted += 1;
  }
  const current = await inForceCommission(now);
  if (current && !current.isActive) {
    await prisma.$transaction([
      prisma.commissionSetting.updateMany({ where: { isActive: true }, data: { isActive: false } }),
      prisma.commissionSetting.update({ where: { id: current.id }, data: { isActive: true } }),
    ]);
    promoted += 1;
  }
  return { host_terms_promoted: promoted };
}

/**
 * Annonce aux hôtes (comptes qui ont au moins une fiche non fermée). Best effort : un email qui
 * ne part pas est journalisé, la programmation reste (le préavis court depuis l'annonce publique
 * dans l'espace hôte, où la hausse à venir est affichée).
 */
export async function notifyHostsOfTermsChange(input: { change: string; effectiveFrom: Date }): Promise<number> {
  const hosts = await prisma.user.findMany({
    where: { deletedAt: null, concierges: { some: { deletedAt: null } } },
    select: { email: true, profile: { select: { fullName: true } } },
  });
  const when = input.effectiveFrom.toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Europe/Paris',
  });
  let sent = 0;
  for (const host of hosts) {
    const ok = await sendEmail({
      to: host.email,
      subject: 'Évolution de vos conditions BikeConciergerie',
      html: hostTermsNoticeEmailHtml({
        customerName: host.profile?.fullName ?? '',
        change: input.change,
        effectiveOn: when,
        noticeDays: HOST_NOTICE_DAYS,
        dashboardUrl: `${env.appUrl.replace(/\/$/, '')}/owner`,
      }),
    });
    if (ok) sent += 1;
    else logger.warn('host_terms.notice_failed', { reason: 'email_not_sent' });
  }
  return sent;
}
