import type { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';
import { getStripe } from './stripe.js';
import { env } from './env.js';
import { ApiError } from './http.js';
import { logger } from './logger.js';
import { emitAvailabilityChanged } from './events.js';
import { acquiredAmount, recordRefund, refundReservation } from './refunds.js';
import { cancelPass } from './passes.js';
import { recordAudit } from './audit.js';
import { sendEmail, passRenewalNoticeEmailHtml, passWithdrawalEmailHtml } from './email.js';

/**
 * Lot AM (D4) — rétractation des pass en abonnement et reconduction des pass annuels.
 *
 * - Rétractation (L221-18) : 14 jours à compter de la souscription. Le pass prend fin tout de
 *   suite ; la période payée est remboursée, moins la part déjà écoulée **si** le cycliste a
 *   demandé que le pass commence avant la fin du délai (L221-25, case horodatée à la
 *   souscription). Sans cette demande, il ne doit rien.
 * - Résiliation L215-1 : un pass annuel reconduit sans que le rappel soit parti
 *   (`free_termination_since`) se résilie à tout moment, la part non écoulée étant rendue.
 *
 * Le stationnement à date déterminée (réservation ordinaire, pass journée) est exclu du droit
 * de rétractation (L221-28 12°) : rien ici ne le concerne.
 */

export { WITHDRAWAL_DAYS, withdrawalEndsAt, withdrawalMode, withdrawalSplit, type WithdrawalKind } from './passWithdrawalRules.js';
import { DAY_MS, OPEN_PASS_STATUSES as OPEN_STATUSES, withdrawalMode, withdrawalSplit, type WithdrawalKind } from './passWithdrawalRules.js';

/** L215-1 : rappel au plus tôt trois mois, au plus tard un mois avant le terme (un jour de marge). */
export const RENEWAL_NOTICE_LEAD_DAYS = 75;
export const RENEWAL_NOTICE_LATEST_DAYS = 31;

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Périodes payées encore à traiter par une rétractation posée à la date `at`. */
const openPeriodsWhere = (passId: string, at: Date): Prisma.ReservationWhereInput => ({
  passId,
  paymentStatus: { in: ['paid', 'partially_refunded'] },
  status: { not: 'cancelled' },
  endDate: { gt: at },
});

const passInclude = {
  plan: true,
  concierge: { select: { id: true, name: true, address: true, city: true } },
} as const;

/**
 * Pass servi au cycliste avec ce qu'il faut pour proposer la rétractation : périodes encore
 * à rembourser d'une rétractation commencée (nouvel essai après une panne).
 */
export async function withWithdrawalState<P extends { id: string; withdrawnAt: Date | null }>(pass: P) {
  const pendingPeriods = pass.withdrawnAt ? await prisma.reservation.count({ where: openPeriodsWhere(pass.id, pass.withdrawnAt) }) : 0;
  return { ...pass, pendingPeriods };
}

const money = (n: number) => n.toLocaleString('fr-FR', { style: 'currency', currency: env.stripeCurrency.toUpperCase() });
const longDate = (d: Date) => d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Paris' });

/**
 * Rétractation (ou résiliation L215-1) demandée par le cycliste. Rejouable : la date est posée
 * une fois (prise atomique) et le prorata se calcule toujours à cette date, si bien qu'un nouvel
 * essai après une panne Stripe retombe sur les mêmes montants et les mêmes clés d'idempotence.
 *
 * 1. date posée ; 2. abonnement Stripe arrêté (plus aucun prélèvement) ; 3. pass clos, accès
 * coupé ; 4. chaque période payée remboursée par `refundReservation` (reprise de la part hôte
 * déjà versée, remboursement de la facture, `recordRefund`) puis ramenée à la date de fin.
 */
export async function withdrawPass(userId: string, passId: string, now: Date = new Date()) {
  const pass = await prisma.pass.findUnique({ where: { id: passId }, include: { concierge: true } });
  if (!pass || pass.userId !== userId) throw new ApiError(404, 'Pass introuvable');
  const mode = withdrawalMode(pass, now);
  if (!mode) {
    throw new ApiError(
      409,
      OPEN_STATUSES.includes(pass.status)
        ? 'Le délai de rétractation de 14 jours est passé : vous pouvez résilier le pass, il s’arrêtera en fin de période'
        : 'Ce pass est déjà terminé',
    );
  }

  // Jamais payé : la rétractation est l'annulation immédiate de la demande (rien à rendre).
  if (pass.status === 'pending' && !pass.withdrawnAt) {
    const cancelled = await cancelPass(userId, passId);
    await prisma.pass.updateMany({ where: { id: passId, withdrawnAt: null }, data: { withdrawnAt: now, withdrawalKind: mode } });
    const updated = await prisma.pass.findUniqueOrThrow({ where: { id: cancelled.id }, include: passInclude });
    return { pass: updated, kind: mode, refunded: 0, retained: 0, firstClaim: true };
  }

  const claim = await prisma.pass.updateMany({
    where: { id: passId, withdrawnAt: null },
    data: { withdrawnAt: now, withdrawalKind: mode, autoRenew: false },
  });
  const claimed = await prisma.pass.findUniqueOrThrow({ where: { id: passId } });
  const at = claimed.withdrawnAt!;
  const kind = claimed.withdrawalKind as WithdrawalKind;

  const stripe = getStripe();
  if (stripe && claimed.stripeSubscriptionId) {
    try {
      const sub = await stripe.subscriptions.retrieve(claimed.stripeSubscriptionId);
      if (sub.status !== 'canceled') await stripe.subscriptions.cancel(claimed.stripeSubscriptionId);
    } catch (err) {
      logger.warn('pass.withdraw_subscription_not_cancelled', { pass_id: passId, error: err instanceof Error ? err.message : String(err) });
      throw new ApiError(502, "L'abonnement n'a pas pu être arrêté chez Stripe : réessayez dans un instant, votre demande est enregistrée");
    }
  }
  await prisma.pass.update({
    where: { id: passId },
    data: {
      status: 'cancelled',
      autoRenew: false,
      endsAt: claimed.endsAt && claimed.endsAt < at ? claimed.endsAt : at,
    },
  });

  // Rétractation sans demande d'exécution immédiate : rien n'est dû (L221-25 al. 3).
  const owesElapsed = kind === 'termination' || !!claimed.immediateStartRequestedAt;
  const periods = await prisma.reservation.findMany({ where: openPeriodsWhere(passId, at), select: { id: true }, orderBy: { startDate: 'asc' } });
  let refunded = 0;
  let retained = 0;
  for (const { id } of periods) {
    const out = await refundReservation({
      reservationId: id,
      passPeriod: true,
      key: 'withdraw',
      load: (tx) => tx.reservation.findUnique({ where: { id }, include: { commission: { include: { payout: true } } } }),
      plan: (r) => {
        if (r.passId !== passId || r.status === 'cancelled' || !['paid', 'partially_refunded'].includes(r.paymentStatus) || r.endDate <= at) {
          throw new ApiError(409, 'Cette période vient de changer : rechargez la page');
        }
        const { refund } = withdrawalSplit({
          total: Number(r.totalAmount),
          acquired: acquiredAmount(r),
          periodStart: r.startDate,
          periodEnd: r.endDate,
          at,
          owesElapsed,
        });
        return { refund, rule: 'prorata' };
      },
      write: async (tx, r, refund, stripeIds) => {
        const acquired = acquiredAmount(r);
        let left = acquired;
        if (refund > 0) {
          ({ left } = await recordRefund(tx, {
            reservation: r,
            refund,
            rule: 'prorata',
            cancellation: false,
            ...stripeIds,
            description: kind === 'withdrawal' ? 'Rétractation du pass (part non écoulée)' : 'Résiliation du pass (L215-1, part non écoulée)',
          }));
        }
        // La période s'arrête à la date de la demande : la part gardée paie un service rendu.
        if (left > 0) await tx.reservation.update({ where: { id: r.id }, data: { endDate: at, status: 'completed' } });
        return { refund, left };
      },
    });
    refunded = round2(refunded + out.refund);
    retained = round2(retained + out.left);
  }
  if (pass.conciergeId) emitAvailabilityChanged(pass.conciergeId);

  if (claim.count === 1 || periods.length > 0) {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, profile: { select: { fullName: true } } } });
    if (user?.email) {
      await sendEmail({
        to: user.email,
        subject: kind === 'withdrawal' ? 'Votre rétractation est enregistrée' : 'Votre résiliation est enregistrée',
        html: passWithdrawalEmailHtml({
          customerName: user.profile?.fullName ?? '',
          siteName: pass.concierge?.name ?? 'BikeConciergerie',
          kind,
          at: longDate(at),
          refunded: money(refunded),
          retained: money(retained),
          passesUrl: `${env.appUrl.replace(/\/$/, '')}/passes`,
        }),
      });
    }
  }

  const updated = await prisma.pass.findUniqueOrThrow({ where: { id: passId }, include: passInclude });
  return { pass: updated, kind, refunded, retained, firstClaim: claim.count === 1 };
}

/**
 * Tâche des rappels (L215-1) : pour chaque pass annuel qui se reconduira, un email entre
 * 75 et 31 jours avant le terme rappelle la possibilité de ne pas le reconduire. La date est
 * posée seulement si l'email est parti ; à défaut, la reconduction ouvre la résiliation à tout
 * moment (`free_termination_since`, posé par `recordPassPeriod`).
 */
export async function sendPassRenewalNotices(now: Date = new Date()): Promise<{ pass_renewal_notices_sent: number }> {
  const due = await prisma.pass.findMany({
    where: {
      status: 'active',
      autoRenew: true,
      withdrawnAt: null,
      plan: { code: 'yearly' },
      endsAt: {
        gt: new Date(now.getTime() + RENEWAL_NOTICE_LATEST_DAYS * DAY_MS),
        lte: new Date(now.getTime() + RENEWAL_NOTICE_LEAD_DAYS * DAY_MS),
      },
      // Le rappel d'une période précédente porte une date passée.
      OR: [{ renewalNoticeFor: null }, { renewalNoticeFor: { lt: now } }],
    },
    include: {
      concierge: { select: { name: true } },
      user: { select: { email: true, profile: { select: { fullName: true } } } },
      reservations: { where: { paymentStatus: { in: ['paid', 'partially_refunded'] } }, orderBy: { startDate: 'desc' }, take: 1, select: { totalAmount: true } },
    },
    take: 200,
  });
  let sent = 0;
  for (const p of due) {
    const price = p.reservations[0] ? Number(p.reservations[0].totalAmount) : null;
    if (!p.user.email || price === null || !p.endsAt) continue;
    const ok = await sendEmail({
      to: p.user.email,
      subject: 'Votre pass annuel arrive à échéance',
      html: passRenewalNoticeEmailHtml({
        customerName: p.user.profile?.fullName ?? '',
        siteName: p.concierge?.name ?? 'BikeConciergerie',
        endsAt: longDate(p.endsAt),
        price: money(price),
        passesUrl: `${env.appUrl.replace(/\/$/, '')}/passes`,
      }),
    });
    if (!ok) continue;
    const marked = await prisma.pass.updateMany({
      where: { id: p.id, renewalNoticeFor: p.renewalNoticeFor },
      data: { renewalNoticeFor: p.endsAt },
    });
    if (marked.count === 1) {
      sent += 1;
      await recordAudit({
        actorId: null,
        action: 'pass.renewal_notice',
        targetType: 'pass',
        targetId: p.id,
        metadata: { ends_at: p.endsAt.toISOString() },
      });
    }
  }
  return { pass_renewal_notices_sent: sent };
}

