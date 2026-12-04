import type { Prisma } from '@prisma/client';
import { recordLedger, ownerReversalAccount } from './ledger.js';
import { ApiError } from './http.js';
import { getStripe } from './stripe.js';
import { recomputePayout } from './penalties.js';

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Posé sur chaque remboursement Stripe émis par l'application. La synchronisation des
 * remboursements faits hors application (P1-7b, `stripeSync.ts`) les ignore : la route les
 * écrit elle-même, parfois après l'arrivée du webhook `charge.refunded`.
 */
export const APP_REFUND_METADATA = { source: 'bikeconciergerie' };

/**
 * Qui rend quoi quand on rembourse une partie de ce qui reste acquis :
 * - `prorata` : plateforme et hôte rendent la même proportion de leur part. Les frais
 *   d'une annulation tardive se partagent donc comme une vente (décision P1-9).
 * - `owner_first` : l'hôte rend d'abord sa part, la plateforme ensuite (litige tranché
 *   en faveur du cycliste).
 */
export type RefundRule = 'prorata' | 'owner_first';

/**
 * Une réservation porte jusqu'à deux ventes : la réservation elle-même et son dépassement
 * (`overstay.ts`), chacune avec son paiement, sa commission et ses écritures. Celles du
 * dépassement ont une référence `OVS-…` : c'est ce qui sépare les deux au grand-livre.
 */
export type SaleKind = 'booking' | 'overstay';
export const OVERSTAY_REF = 'OVS-';

/** Lignes de remboursement d'une vente au grand-livre (jamais celles de l'autre vente). */
export function saleRefundWhere(reservationId: string, sale: SaleKind): Prisma.LedgerEntryWhereInput {
  return sale === 'overstay'
    ? { reservationId, account: 'refund', reference: { startsWith: OVERSTAY_REF } }
    : { reservationId, account: 'refund', NOT: { reference: { startsWith: OVERSTAY_REF } } };
}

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
  /** Lot de versement : son statut (détachement, garde) et son transfert Stripe (reprise, P1-14). */
  payout?: { status: string; stripeTransferId: string | null } | null;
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

/**
 * P1-14 : quand la part hôte a déjà été versée, elle est reprise sur le transfert Stripe
 * du lot **avant** de rembourser le cycliste. Si Stripe refuse (solde du compte connecté
 * insuffisant, transfert introuvable), rien n'est remboursé : 409, traitement manuel.
 *
 * La clé d'idempotence dérive de l'état (commission, reste acquis, montant) : tant que le
 * remboursement n'est pas écrit, un nouvel essai retombe sur la même reprise au lieu d'en
 * créer une seconde. Mode mock (sans Stripe) : rien à reprendre, le grand-livre suffit.
 *
 * Retourne l'id de la reprise Stripe, ou null s'il n'y en a pas eu.
 */
export async function clawbackOwnerShare(
  reservation: RefundInput['reservation'],
  refund: number,
  rule: RefundRule,
): Promise<string | null> {
  const c = reservation.commission;
  if (!c || c.status !== 'paid' || refund <= 0) return null;
  const { ownerCut } = splitRefund(Number(c.platformAmount), Number(c.ownerPayoutAmount), refund, rule);
  if (ownerCut <= 0) return null;
  const stripe = getStripe();
  if (!stripe) return null;

  const transferId = c.payout?.stripeTransferId;
  if (!transferId) {
    throw new ApiError(
      409,
      "La part de l'hôte a été versée sans transfert Stripe identifiable : remboursement à traiter manuellement",
    );
  }
  const cents = (n: number) => Math.round(n * 100);
  try {
    const reversal = await stripe.transfers.createReversal(
      transferId,
      { amount: cents(ownerCut), metadata: { reservationId: reservation.id, commissionId: c.id } },
      { idempotencyKey: `clawback_${c.id}_${cents(acquiredAmount(reservation))}_${cents(ownerCut)}` },
    );
    return reversal.id;
  } catch {
    throw new ApiError(
      409,
      "Stripe refuse de reprendre la part déjà versée à l'hôte (solde insuffisant ?) : aucun remboursement émis, traitement manuel requis",
    );
  }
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
  /** Id de la reprise Stripe sur le transfert de l'hôte (P1-14), tracé au grand-livre. */
  clawbackId?: string | null;
  /** Référence au grand-livre (défaut `RES-xxxxxxxx`, `OVS-xxxxxxxx` pour un dépassement).
   *  Les synchronisations Stripe (P1-7b) y mettent l'objet Stripe d'origine pour ne jamais
   *  écrire deux fois le même mouvement ; celle d'un dépassement commence par `OVS-`. */
  reference?: string;
  /** Vente remboursée (défaut : la réservation). Pour un dépassement, `reservation` porte
   *  son montant et sa commission (`overstaySale`), et seul `overstay_status` change. */
  sale?: SaleKind;
  /** Frais d'annulation déjà retenus, rendus ensuite (place relouée après une non-présentation,
   *  P1-11) : la part plateforme reprise sort de `cancellation_fee`, où elle avait été classée. */
  fromCancellationFee?: boolean;
}

/**
 * Le montant d'un lot est figé au rattachement : une commission dont le montant change (ou
 * qui est gelée) ne doit pas y rester, sinon le lot verserait l'ancien montant. On la
 * détache d'un lot pas encore versé (le lot suivant reprendra ce qui reste dû) et on
 * recalcule le lot ; vide, il est annulé.
 * ponytail: un lot passé « processing » entre assertRefundable et ici n'est pas revérifié
 * (fenêtre de quelques ms) ; verrouiller la ligne du lot si cela arrive un jour.
 */
export async function detachFromUnpaidPayout(tx: Prisma.TransactionClient, c: CommissionRow) {
  if (!c.payoutId || !c.payout || !['pending', 'failed'].includes(c.payout.status)) return;
  await tx.commission.update({ where: { id: c.id }, data: { payoutId: null } });
  await recomputePayout(tx, c.payoutId);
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
  const { reservation, refund, rule, cancellation, clawbackId } = input;
  const description = clawbackId ? `${input.description} — part hôte reprise (${clawbackId})` : input.description;
  const c = reservation.commission;
  const acquired = acquiredAmount(reservation);
  if (refund < 0 || refund > acquired + 0.001) {
    throw new Error(`Remboursement ${refund} hors de [0, ${acquired}]`);
  }
  const left = round2(acquired - refund);
  const platform = c ? Number(c.platformAmount) : 0;
  const owner = c ? Number(c.ownerPayoutAmount) : 0;
  const { platformCut, ownerCut } = c ? splitRefund(platform, owner, refund, rule) : { platformCut: 0, ownerCut: 0 };

  const overstay = input.sale === 'overstay';
  if (overstay && cancellation) throw new Error("Un dépassement ne s'annule pas : il se rembourse");
  if (input.fromCancellationFee && cancellation) throw new Error('Des frais déjà retenus se remboursent sans nouvelle annulation');
  if (overstay && input.reference && !input.reference.startsWith(OVERSTAY_REF)) {
    throw new Error(`Référence de dépassement sans préfixe ${OVERSTAY_REF} : ${input.reference}`);
  }
  const reservationData: Prisma.ReservationUpdateInput = {};
  if (overstay) {
    // Le dépassement remboursé ne touche ni la réservation ni son paiement.
    if (refund > 0) reservationData.overstayStatus = left === 0 ? 'refunded' : 'partially_refunded';
  } else {
    if (refund > 0) reservationData.paymentStatus = left === 0 ? 'refunded' : 'partially_refunded';
    if (cancellation || left === 0) reservationData.status = 'cancelled';
  }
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

  if (c && refund > 0) await detachFromUnpaidPayout(tx, c);

  // Annulation : ce que la plateforme garde n'est plus une commission sur une prestation
  // rendue mais des frais d'annulation — même montant, autre compte.
  const feeShare = cancellation ? round2(platform - platformCut) : 0;
  await recordLedger(
    tx,
    {
      entryType: cancellation ? 'cancellation' : 'refund',
      occurredAt: new Date(),
      reference: input.reference ?? `${overstay ? OVERSTAY_REF : 'RES-'}${reservation.id.slice(0, 8)}`,
      description,
      ownerId: c?.ownerId ?? null,
      reservationId: reservation.id,
    },
    [
      { account: 'refund', amount: refund },
      ...(input.fromCancellationFee
        ? [{ account: 'cancellation_fee' as const, amount: -platformCut }]
        : [
            { account: 'platform_commission' as const, amount: -(platformCut + feeShare) },
            { account: 'cancellation_fee' as const, amount: feeShare },
          ]),
      ...(c ? [{ account: ownerReversalAccount(c.status), amount: -ownerCut }] : []),
    ],
  );

  return { left, platformCut, ownerCut, cancellationFee: cancellation ? left : 0 };
}
