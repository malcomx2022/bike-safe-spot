import type { Prisma } from '@prisma/client';
import { recordLedger, ownerReversalAccount } from './ledger.js';
import { ApiError } from './http.js';

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Qui rend quoi quand on rembourse une partie de ce qui reste acquis :
 * - `prorata` : plateforme et hôte rendent la même proportion de leur part. Les frais
 *   d'une annulation tardive se partagent donc comme une vente (décision P1-9).
 * - `owner_first` : l'hôte rend d'abord sa part, la plateforme ensuite (litige tranché
 *   en faveur du cycliste).
 */
export type RefundRule = 'prorata' | 'owner_first';

/** Répartition au centime : `platformCut + ownerCut === refund`, chacun borné par sa part. */
export function splitRefund(platform: number, owner: number, refund: number, rule: RefundRule) {
  if (rule === 'owner_first') {
    const ownerCut = round2(Math.min(refund, owner));
    return { ownerCut, platformCut: round2(refund - ownerCut) };
  }
  const acquired = platform + owner;
  const platformCut = acquired > 0 ? round2((platform * refund) / acquired) : 0;
  return { platformCut, ownerCut: round2(refund - platformCut) };
}

type CommissionRow = {
  id: string;
  ownerId: string;
  status: string;
  platformAmount: Prisma.Decimal | number;
  ownerPayoutAmount: Prisma.Decimal | number;
  payoutId?: string | null;
  /** Lot de versement de la commission (inclure `payout` dans la requête). */
  payout?: { status: string } | null;
};

/**
 * À appeler avant tout appel Stripe : une commission dont le lot est en cours de virement
 * ne peut pas changer de montant sans fausser ce virement. 409, réessayer ensuite.
 */
export function assertRefundable(reservation: { commission: CommissionRow | null }) {
  if (reservation.commission?.payout?.status === 'processing') {
    throw new ApiError(409, 'Un versement contenant cette réservation est en cours : réessayez dans quelques minutes');
  }
}

/**
 * Ce qui reste acquis sur une réservation payée : la commission courante (plateforme +
 * hôte), déjà diminuée des remboursements partiels précédents. Sans commission (données
 * antérieures au règlement), le total.
 */
export function acquiredAmount(reservation: { totalAmount: Prisma.Decimal | number; commission: CommissionRow | null }) {
  const c = reservation.commission;
  return round2(c ? Number(c.platformAmount) + Number(c.ownerPayoutAmount) : Number(reservation.totalAmount));
}

export interface RefundInput {
  reservation: {
    id: string;
    totalAmount: Prisma.Decimal | number;
    commission: CommissionRow | null;
  };
  /** Montant rendu au cycliste ; 0 pour une annulation à 100 % de frais. */
  refund: number;
  rule: RefundRule;
  /** Annulation : la réservation passe `cancelled` et la part plateforme des frais retenus
   *  est reclassée de `platform_commission` en `cancellation_fee`. */
  cancellation: boolean;
  description: string;
}

/**
 * Seule écriture d'un remboursement : statut de paiement, commission et grand-livre,
 * dans la transaction de l'appelant. L'appel Stripe se fait avant, hors transaction.
 *
 * - reste acquis nul ⇒ `refunded`, commission `refunded` ; sinon `partially_refunded`,
 *   commission diminuée de sa part (jamais un `refunded` qui ferait disparaître le reçu) ;
 * - le grand-livre reste équilibré : `refund +R`, chaque part reprise de son compte (part
 *   hôte depuis `owner_paid` si elle a déjà été versée, voir P1-14).
 */
export async function recordRefund(tx: Prisma.TransactionClient, input: RefundInput) {
  const { reservation, refund, rule, cancellation, description } = input;
  const c = reservation.commission;
  const acquired = acquiredAmount(reservation);
  if (refund < 0 || refund > acquired + 0.001) {
    throw new Error(`Remboursement ${refund} hors de [0, ${acquired}]`);
  }
  const left = round2(acquired - refund);
  const platform = c ? Number(c.platformAmount) : 0;
  const owner = c ? Number(c.ownerPayoutAmount) : 0;
  const { platformCut, ownerCut } = c ? splitRefund(platform, owner, refund, rule) : { platformCut: 0, ownerCut: 0 };

  const reservationData: Prisma.ReservationUpdateInput = {};
  if (refund > 0) reservationData.paymentStatus = left === 0 ? 'refunded' : 'partially_refunded';
  if (cancellation || left === 0) reservationData.status = 'cancelled';
  if (Object.keys(reservationData).length > 0) {
    await tx.reservation.update({ where: { id: reservation.id }, data: reservationData });
  }

  if (c && refund > 0) {
    await tx.commission.update({
      where: { id: c.id },
      data:
        left === 0
          ? { status: 'refunded' }
          : {
              platformAmount: round2(platform - platformCut),
              commissionAmount: round2(platform - platformCut),
              ownerPayoutAmount: round2(owner - ownerCut),
            },
    });
  }

  // Le montant d'un lot est figé au rattachement : une commission remboursée qui y resterait
  // serait versée à son ancien montant. On la détache d'un lot pas encore versé (le lot
  // suivant reprendra ce qui reste dû) et on recalcule le lot ; vide, il est annulé.
  // ponytail: un lot passé « processing » entre assertRefundable et ici n'est pas revérifié
  // (fenêtre de quelques ms) ; verrouiller la ligne du lot si cela arrive un jour.
  if (c?.payoutId && refund > 0 && c.payout && ['pending', 'failed'].includes(c.payout.status)) {
    await tx.commission.update({ where: { id: c.id }, data: { payoutId: null } });
    const rest = await tx.commission.aggregate({
      where: { payoutId: c.payoutId },
      _sum: { ownerPayoutAmount: true },
      _count: { _all: true },
    });
    await tx.payout.update({
      where: { id: c.payoutId },
      data:
        rest._count._all === 0
          ? { status: 'cancelled', amount: 0, commissionCount: 0 }
          : { amount: rest._sum.ownerPayoutAmount ?? 0, commissionCount: rest._count._all },
    });
  }

  // Annulation : ce que la plateforme garde n'est plus une commission sur une prestation
  // rendue mais des frais d'annulation — même montant, autre compte.
  const feeShare = cancellation ? round2(platform - platformCut) : 0;
  await recordLedger(
    tx,
    {
      entryType: cancellation ? 'cancellation' : 'refund',
      occurredAt: new Date(),
      reference: `RES-${reservation.id.slice(0, 8)}`,
      description,
      ownerId: c?.ownerId ?? null,
      reservationId: reservation.id,
    },
    [
      { account: 'refund', amount: refund },
      { account: 'platform_commission', amount: -(platformCut + feeShare) },
      { account: 'cancellation_fee', amount: feeShare },
      ...(c ? [{ account: ownerReversalAccount(c.status), amount: -ownerCut }] : []),
    ],
  );

  return { left, platformCut, ownerCut, cancellationFee: cancellation ? left : 0 };
}
