import { Prisma } from '@prisma/client';
import { ApiError } from './http.js';
import type { PlatformSettings } from './platformSettings.js';

/**
 * Pénalité de l'hôte qui annule une réservation payée (DECISIONS_JURIDIQUES §1.3).
 *
 * Elle est due à la plateforme et **distincte** du remboursement du cycliste, qui reste
 * intégral. Elle n'est jamais prélevée : elle se compense sur un versement à venir
 * (`runPayouts` la rattache à un lot, `processPayout` l'écrit au grand-livre), au besoin
 * en plusieurs fois, ou un admin la remet (force majeure). Tant que les versements ne
 * l'ont pas entièrement couverte, le reste est dû.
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
 * Net minimal laissé à l'hôte sur un lot qui compense des pénalités : on ne vire jamais
 * un montant nul, négatif ou symbolique. Ce qui ne tient pas attend le lot suivant.
 */
export const MIN_NET_PAYOUT = new Prisma.Decimal(1);

/** Ce qui reste à recouvrer : le montant moins les parts déjà compensées sur des versements. */
export function penaltyRemaining(p: { amount: Prisma.Decimal; offsets: { amount: Prisma.Decimal }[] }) {
  const settled = p.offsets.reduce((sum, o) => sum.add(o.amount), ZERO);
  const left = p.amount.sub(settled);
  return left.gt(0) ? left : ZERO;
}

/**
 * Rattache à un lot les pénalités dues de l'hôte, les plus anciennes d'abord, en laissant
 * au moins `MIN_NET_PAYOUT` à virer. Une pénalité qui ne tient pas entière est compensée
 * **en partie** (`offsetAmount`) : le reste attend les lots suivants, sans quoi une
 * pénalité plus grande que chaque lot ne serait jamais recouvrée. Retourne le total rattaché.
 */
export async function attachPenalties(
  tx: Prisma.TransactionClient,
  payoutId: string,
  ownerId: string,
  gross: Prisma.Decimal,
): Promise<Prisma.Decimal> {
  const due = await tx.hostPenalty.findMany({
    // Une pénalité en cours de paiement direct (§ 7.2) ne se compense plus sur un lot.
    where: { ownerId, status: 'pending', payoutId: null, paymentIntentId: null },
    orderBy: { createdAt: 'asc' },
    select: { id: true, amount: true, offsets: { select: { amount: true } } },
  });
  let total = ZERO;
  for (const penalty of due) {
    const room = gross.sub(total).sub(MIN_NET_PAYOUT);
    if (!room.gt(0)) break;
    const remaining = penaltyRemaining(penalty);
    if (!remaining.gt(0)) continue;
    // Montants en centimes : `room` l'est déjà (sommes de Decimal(10,2)).
    const part = Prisma.Decimal.min(remaining, room);
    // Garde `payoutId IS NULL` : un lot concurrent ne rattache pas la même pénalité.
    const claimed = await tx.hostPenalty.updateMany({
      where: { id: penalty.id, status: 'pending', payoutId: null, paymentIntentId: null },
      data: { payoutId, offsetAmount: part },
    });
    if (claimed.count === 1) total = total.add(part);
  }
  return total;
}

/** Détache d'un lot ses pénalités encore dues : elles attendront un autre lot. */
export async function releasePenalties(tx: Prisma.TransactionClient, payoutId: string) {
  await tx.hostPenalty.updateMany({
    where: { payoutId, status: 'pending' },
    data: { payoutId: null, offsetAmount: 0 },
  });
}

/**
 * Au versement d'un lot (dans la transaction qui l'écrit au grand-livre) : chaque part
 * rattachée devient une ligne `host_penalty_offsets` ; la pénalité entièrement recouvrée
 * passe `settled`, les autres sont détachées et attendent le lot suivant. Retourne le
 * total compensé, qui doit égaler `payouts.penalty_amount`.
 */
export async function settlePenaltyOffsets(tx: Prisma.TransactionClient, payoutId: string, now: Date) {
  const attached = await tx.hostPenalty.findMany({
    where: { payoutId, status: 'pending' },
    select: { id: true, amount: true, offsetAmount: true, offsets: { select: { amount: true } } },
  });
  let total = ZERO;
  for (const penalty of attached) {
    if (!penalty.offsetAmount.gt(0)) continue;
    await tx.hostPenaltyOffset.create({ data: { penaltyId: penalty.id, payoutId, amount: penalty.offsetAmount } });
    total = total.add(penalty.offsetAmount);
    const left = penaltyRemaining(penalty).sub(penalty.offsetAmount);
    await tx.hostPenalty.update({
      where: { id: penalty.id },
      data: left.gt(0)
        ? { payoutId: null, offsetAmount: 0 }
        : { status: 'settled', settledAt: now, offsetAmount: 0 },
    });
  }
  return total;
}

/**
 * Recalcule un lot non versé depuis ses commissions et ses pénalités, après qu'une
 * commission en est sortie ou qu'une pénalité a été remise. Vide, il est annulé ; sinon
 * ses pénalités sont détachées puis rattachées à nouveau sur ce qui reste à virer.
 */
export async function recomputePayout(tx: Prisma.TransactionClient, payoutId: string) {
  const rest = await tx.commission.aggregate({
    where: { payoutId },
    _sum: { ownerPayoutAmount: true },
    _count: { _all: true },
  });
  const gross = rest._sum.ownerPayoutAmount ?? ZERO;
  await releasePenalties(tx, payoutId);
  if (rest._count._all === 0) {
    await tx.payout.update({
      where: { id: payoutId },
      data: { status: 'cancelled', amount: 0, penaltyAmount: 0, commissionCount: 0 },
    });
    return;
  }
  const { ownerId } = await tx.payout.findUniqueOrThrow({ where: { id: payoutId }, select: { ownerId: true } });
  const penalties = await attachPenalties(tx, payoutId, ownerId, gross);
  await tx.payout.update({
    where: { id: payoutId },
    data: { amount: gross.sub(penalties), penaltyAmount: penalties, commissionCount: rest._count._all },
  });
}

/**
 * Lot M : verrouille le lot qui compense une pénalité puis la pénalité (ordre de
 * `processPayout` : lot, commissions, pénalités), pour la transaction. Sans cela, un lot
 * passé « processing » après la lecture écrivait la compensation d'une pénalité remise ou
 * payée en direct. Relire la pénalité ensuite.
 */
export async function lockPenaltyRows(tx: Prisma.TransactionClient, penaltyId: string) {
  const before = await tx.$queryRaw<{ payout_id: string | null }[]>`
    SELECT payout_id FROM host_penalties WHERE id = ${penaltyId}::uuid`;
  const first = before[0]?.payout_id ?? null;
  if (first) await tx.$queryRaw`SELECT id FROM payouts WHERE id = ${first}::uuid FOR UPDATE`;
  const locked = await tx.$queryRaw<{ payout_id: string | null }[]>`
    SELECT payout_id FROM host_penalties WHERE id = ${penaltyId}::uuid FOR UPDATE`;
  const now = locked[0]?.payout_id ?? null;
  if (now && now !== first) await tx.$queryRaw`SELECT id FROM payouts WHERE id = ${now}::uuid FOR UPDATE`;
}

/**
 * Remise d'une pénalité par un admin (force majeure, erreur) : remet ce qui reste à
 * recouvrer ; les parts déjà compensées sur des versements restent acquises. Impossible
 * une fois soldée, ou pendant que son lot est en cours de virement.
 */
export async function waivePenalty(
  tx: Prisma.TransactionClient,
  id: string,
  by: { adminId: string; reason: string },
) {
  await lockPenaltyRows(tx, id);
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
    data: {
      status: 'waived',
      payoutId: null,
      offsetAmount: 0,
      waivedAt: new Date(),
      waivedById: by.adminId,
      waiveReason: by.reason,
    },
  });
  if (claimed.count === 0) throw new ApiError(409, 'Cette pénalité vient de changer : rechargez-la');
  if (penalty.payoutId && penalty.payout && ['pending', 'failed'].includes(penalty.payout.status)) {
    await recomputePayout(tx, penalty.payoutId);
  }
  return tx.hostPenalty.findUniqueOrThrow({ where: { id } });
}
