import { Prisma } from '@prisma/client';
import { ApiError } from './http.js';
import type { PlatformSettings } from './platformSettings.js';

/**
 * Pénalité de l'hôte qui annule une réservation payée (DECISIONS_JURIDIQUES §1.3).
 *
 * Elle est due à la plateforme et **distincte** du remboursement du cycliste, qui reste
 * intégral. Elle n'est jamais prélevée : elle se compense sur un versement à venir
 * (`runPayouts` la rattache à un lot, `processPayout` l'écrit au grand-livre), ou un
 * admin la remet (force majeure). Tant qu'aucun versement ne la couvre, elle reste due.
 */

const round2 = (n: number) => Math.round(n * 100) / 100;
const ZERO = new Prisma.Decimal(0);

type PenaltyRule = Pick<
  PlatformSettings,
  'host_cancel_penalty_rate' | 'host_cancel_penalty_min' | 'host_cancel_penalty_max'
>;

/** Un taux du montant payé, avec un minimum et un plafond (le plafond l'emporte). */
export function hostPenaltyAmount(paid: number, rule: PenaltyRule): number {
  const raw = Math.max(rule.host_cancel_penalty_min, rule.host_cancel_penalty_rate * paid);
  return round2(Math.max(0, Math.min(rule.host_cancel_penalty_max, raw)));
}

/** À appeler dans la transaction qui annule la réservation. Sans effet si le montant est nul. */
export async function recordHostPenalty(
  tx: Prisma.TransactionClient,
  input: { ownerId: string; reservationId: string; amount: number },
) {
  if (input.amount <= 0) return null;
  return tx.hostPenalty.create({ data: input });
}

/**
 * Rattache à un lot les pénalités dues de l'hôte, les plus anciennes d'abord, tant que le
 * lot garde un montant à virer : un virement nul ou négatif n'existe pas, la pénalité qui
 * ne tient pas attend le lot suivant. Retourne le total rattaché.
 */
export async function attachPenalties(
  tx: Prisma.TransactionClient,
  payoutId: string,
  ownerId: string,
  gross: Prisma.Decimal,
): Promise<Prisma.Decimal> {
  const due = await tx.hostPenalty.findMany({
    where: { ownerId, status: 'pending', payoutId: null },
    orderBy: { createdAt: 'asc' },
    select: { id: true, amount: true },
  });
  let total = ZERO;
  for (const penalty of due) {
    if (!gross.sub(total).sub(penalty.amount).gt(0)) continue;
    // Garde `payoutId IS NULL` : un lot concurrent ne rattache pas la même pénalité.
    const claimed = await tx.hostPenalty.updateMany({
      where: { id: penalty.id, status: 'pending', payoutId: null },
      data: { payoutId },
    });
    if (claimed.count === 1) total = total.add(penalty.amount);
  }
  return total;
}

/** Détache d'un lot ses pénalités encore dues : elles attendront un autre lot. */
export async function releasePenalties(tx: Prisma.TransactionClient, payoutId: string) {
  await tx.hostPenalty.updateMany({ where: { payoutId, status: 'pending' }, data: { payoutId: null } });
}

/**
 * Recalcule un lot non versé depuis ses commissions et ses pénalités, après qu'une
 * commission en est sortie ou qu'une pénalité a été remise. Vide, il est annulé ; si les
 * pénalités ne tiennent plus dans ce qui reste, elles sont détachées.
 */
export async function recomputePayout(tx: Prisma.TransactionClient, payoutId: string) {
  const rest = await tx.commission.aggregate({
    where: { payoutId },
    _sum: { ownerPayoutAmount: true },
    _count: { _all: true },
  });
  const gross = rest._sum.ownerPayoutAmount ?? ZERO;
  if (rest._count._all === 0) {
    await releasePenalties(tx, payoutId);
    await tx.payout.update({
      where: { id: payoutId },
      data: { status: 'cancelled', amount: 0, penaltyAmount: 0, commissionCount: 0 },
    });
    return;
  }
  const held = await tx.hostPenalty.aggregate({ where: { payoutId, status: 'pending' }, _sum: { amount: true } });
  let penalties = held._sum.amount ?? ZERO;
  if (!gross.sub(penalties).gt(0)) {
    await releasePenalties(tx, payoutId);
    penalties = ZERO;
  }
  await tx.payout.update({
    where: { id: payoutId },
    data: { amount: gross.sub(penalties), penaltyAmount: penalties, commissionCount: rest._count._all },
  });
}

/**
 * Remise d'une pénalité par un admin (force majeure, erreur). Impossible une fois
 * compensée, ou pendant que son lot est en cours de virement.
 */
export async function waivePenalty(
  tx: Prisma.TransactionClient,
  id: string,
  by: { adminId: string; reason: string },
) {
  const penalty = await tx.hostPenalty.findUnique({ where: { id }, include: { payout: true } });
  if (!penalty) throw new ApiError(404, 'Pénalité introuvable');
  if (penalty.status !== 'pending') {
    throw new ApiError(409, penalty.status === 'settled' ? 'Cette pénalité a déjà été compensée sur un versement' : 'Cette pénalité a déjà été remise');
  }
  if (penalty.payout && !['pending', 'failed', 'cancelled'].includes(penalty.payout.status)) {
    throw new ApiError(409, 'Le versement qui compense cette pénalité est en cours : réessayez dans quelques minutes');
  }
  const claimed = await tx.hostPenalty.updateMany({
    where: { id, status: 'pending' },
    data: { status: 'waived', payoutId: null, waivedAt: new Date(), waivedById: by.adminId, waiveReason: by.reason },
  });
  if (claimed.count === 0) throw new ApiError(409, 'Cette pénalité vient de changer : rechargez-la');
  if (penalty.payoutId && penalty.payout && ['pending', 'failed'].includes(penalty.payout.status)) {
    await recomputePayout(tx, penalty.payoutId);
  }
  return tx.hostPenalty.findUniqueOrThrow({ where: { id } });
}
