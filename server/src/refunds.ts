import type { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';
import { recordLedger, ownerReversalAccount } from './ledger.js';
import { ApiError } from './http.js';
import { getStripe } from './stripe.js';
import { env } from './env.js';
import { recordAudit } from './audit.js';
import { logger } from './logger.js';
import { recomputePayout } from './penalties.js';
import { stripeOutcomeUnknown } from './stripeErrors.js';
import { alertAdmins } from './adminAlerts.js';

const round2 = (n: number) => Math.round(n * 100) / 100;
const cents = (n: number) => Math.round(n * 100);

/**
 * Posé sur chaque remboursement Stripe émis par l'application. La synchronisation des
 * remboursements faits hors application (P1-7b, `stripeSync.ts`) les ignore : la route les
 * écrit elle-même, parfois après l'arrivée du webhook `charge.refunded`.
 */
export const APP_REFUND_METADATA = { source: 'bikeconciergerie' };
/** Marque des remboursements de paiements orphelins (rendus sans vente écrite). */
export const ORPHAN_REFUND_KIND = 'orphan';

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
  // Lot Q : une commission remboursée en entier garde ses montants (statut `refunded`) ; il ne
  // reste rien d'acquis — comme `acquired_amount` du sérialiseur. Sinon une contestation perdue
  // après un remboursement total écrivait un second remboursement complet.
  if (c?.status === 'refunded') return 0;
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
  const acquired = String(cents(acquiredAmount(reservation)));

  // Lot Q : une reprise faite pour cet état (même commission, même reste acquis) et jamais
  // suivie d'un remboursement écrit — processus tombé entre les deux — est retrouvée par ses
  // métadonnées : réutilisée si elle a le bon montant, rendue à l'hôte sinon. Une reprise
  // écrite a changé le reste acquis : elle ne correspond plus.
  let leftovers: { id: string; amount: number; metadata?: Record<string, string> | null }[];
  // Lot AB : reprises de cet état déjà rendues à l'hôte. Leur clé d'idempotence ne doit plus
  // servir : pendant 24 h, Stripe renverrait la reprise rendue au lieu d'en faire une nouvelle,
  // et le remboursement partait sans que rien ne soit repris.
  let returned = 0;
  try {
    const list = await stripe.transfers.listReversals(transferId, { limit: 100 });
    const sameState = list.data.filter((r) => r.metadata?.commissionId === c.id && r.metadata?.acquired === acquired);
    leftovers = sameState.filter((r) => !r.metadata?.returned);
    returned = sameState.length - leftovers.length;
  } catch {
    throw new ApiError(502, "Stripe ne répond pas : la part de l'hôte n'a pas pu être vérifiée, aucun remboursement émis");
  }
  // Lot AG : une reprise déjà rendue à l'hôte dont le marquage a échoué (virement de retour
  // fait, `updateReversal` tombé) n'est jamais réutilisée : la plateforme rembourserait le
  // cycliste sans rien avoir repris. Le virement de retour se retrouve par son groupe.
  if (leftovers.length > 0) {
    const unmarked: typeof leftovers = [];
    for (const r of leftovers) {
      let back: string | null;
      try {
        back = await clawbackReturnTransfer(r.id);
      } catch {
        throw new ApiError(502, "Stripe ne répond pas : la part de l'hôte n'a pas pu être vérifiée, aucun remboursement émis");
      }
      if (back) {
        await markClawbackReturned(transferId, r.id, back);
        returned++;
      } else {
        unmarked.push(r);
      }
    }
    leftovers = unmarked;
  }
  const reusable = leftovers.find((r) => r.amount === cents(ownerCut));
  if (reusable) return reusable.id;
  for (const r of leftovers) {
    try {
      await returnClawback({ transferId, id: r.id, amount: r.amount, ownerId: c.ownerId });
      returned++;
    } catch {
      throw new ApiError(
        409,
        "Une reprise précédente de la part de l'hôte n'a pas pu lui être rendue : aucun remboursement émis, traitement manuel requis",
      );
    }
  }

  try {
    const reversal = await stripe.transfers.createReversal(
      transferId,
      { amount: cents(ownerCut), metadata: { reservationId: reservation.id, commissionId: c.id, acquired } },
      { idempotencyKey: `clawback_${c.id}_${acquired}_${cents(ownerCut)}${returned > 0 ? `_r${returned}` : ''}` },
    );
    return reversal.id;
  } catch (err) {
    if (!stripeOutcomeUnknown(err)) {
      throw new ApiError(
        409,
        "Stripe refuse de reprendre la part déjà versée à l'hôte (solde insuffisant ?) : aucun remboursement émis, traitement manuel requis",
      );
    }
    // Lot AG : résultat inconnu (coupure, 5xx, 409, 429) — la reprise a pu être faite. Elle est
    // relue par ses métadonnées : trouvée, elle sert ; sinon 502 « réessayez », jamais « refusée »
    // (un admin aurait repris la part à la main une seconde fois). Un nouvel essai du même état
    // retombe sur la même clé, ou retrouve la reprise par `listReversals`.
    let found: { id: string } | undefined;
    try {
      const again = await stripe.transfers.listReversals(transferId, { limit: 100 });
      found = again.data.find(
        (r) =>
          r.metadata?.commissionId === c.id &&
          r.metadata?.acquired === acquired &&
          !r.metadata?.returned &&
          r.amount === cents(ownerCut),
      );
    } catch {
      found = undefined;
    }
    if (found) return found.id;
    logger.warn('payment.clawback_outcome_unknown', {
      reservation_id: reservation.id,
      commission_id: c.id,
      error: err instanceof Error ? err.message : String(err),
    });
    await alertAdmins("Reprise de la part de l'hôte : résultat inconnu", [
      `Stripe n'a pas répondu à la reprise de ${round2(ownerCut).toFixed(2)} € sur le virement ${transferId} (réservation ${reservation.id}).`,
      "Aucun remboursement n'a été émis. Un nouvel essai retrouvera la reprise si elle a été faite : ne la reprenez pas à la main.",
    ]);
    throw new ApiError(502, CLAWBACK_OUTCOME_UNKNOWN_MESSAGE);
  }
}

/** Lot AG : message d'une reprise de la part hôte dont le résultat est inconnu (réessayer). */
export const CLAWBACK_OUTCOME_UNKNOWN_MESSAGE =
  "Stripe ne répond pas : la reprise de la part de l'hôte n'a pas pu être confirmée, aucun remboursement émis. Réessayez dans quelques minutes";

/** Groupe Stripe du virement qui rend une reprise à l'hôte (une reprise ⇒ un groupe). */
const clawbackReturnGroup = (reversalId: string) => `clawback_return_${reversalId}`;

/**
 * Lot AG : virement de retour déjà fait pour cette reprise, ou null. Cherché par son groupe :
 * la clé d'idempotence du virement ne vaut que 24 h, et le marquage de la reprise peut avoir
 * échoué après le virement. Lève une erreur si Stripe ne répond pas.
 */
export async function clawbackReturnTransfer(reversalId: string): Promise<string | null> {
  const stripe = getStripe();
  if (!stripe) return null;
  const list = await stripe.transfers.list({ transfer_group: clawbackReturnGroup(reversalId), limit: 1 });
  return list?.data?.[0]?.id ?? null;
}

/** Marque la reprise rendue ; un échec est seulement journalisé (le groupe fait foi). */
async function markClawbackReturned(transferId: string, reversalId: string, returnTransferId: string) {
  try {
    await getStripe()!.transfers.updateReversal(transferId, reversalId, { metadata: { returned: returnTransferId } });
  } catch (err) {
    logger.warn('payment.clawback_mark_failed', {
      reversal: reversalId,
      transfer: returnTransferId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * Lot Q : rend à l'hôte une reprise de sa part qui n'a été suivie d'aucun remboursement
 * (remboursement Stripe refusé après la reprise, ou reprise orpheline d'un essai interrompu).
 * Un virement vers son compte connecté, idempotent par reprise (clé, et groupe
 * `clawback_return_<reprise>` relu avant tout virement — Lot AG), marqué sur la reprise.
 * Lève une erreur si Stripe refuse : l'appelant alerte, traitement manuel.
 */
export async function returnClawback(reversal: { transferId: string; id: string; amount: number; ownerId: string }): Promise<string> {
  const stripe = getStripe();
  if (!stripe) throw new Error('Stripe non configuré');
  // Lot AG : un retour déjà fait (marquage tombé, ou clé d'idempotence expirée après 24 h) n'est
  // jamais refait — l'hôte serait payé deux fois.
  const already = await clawbackReturnTransfer(reversal.id);
  if (already) {
    await markClawbackReturned(reversal.transferId, reversal.id, already);
    return already;
  }
  const profile = await prisma.profile.findUnique({ where: { id: reversal.ownerId }, select: { stripeAccountId: true } });
  if (!profile?.stripeAccountId) throw new Error("Compte de versement de l'hôte introuvable");
  const transfer = await stripe.transfers.create(
    {
      amount: reversal.amount,
      currency: env.stripeCurrency,
      destination: profile.stripeAccountId,
      transfer_group: clawbackReturnGroup(reversal.id),
      metadata: { kind: 'clawback_return', reversal_id: reversal.id },
    },
    { idempotencyKey: `clawback_return_${reversal.id}` },
  );
  // Marque la reprise : plus jamais réutilisée ni rendue une seconde fois. L'argent est rendu
  // même si le marquage échoue : le groupe du virement le dit (`clawbackReturnTransfer`).
  await markClawbackReturned(reversal.transferId, reversal.id, transfer.id);
  return transfer.id;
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
  /** Lot M : id du remboursement Stripe émis par l'application, porté par la référence par
   *  défaut (`RES-xxxxxxxx/re_…`). La synchronisation retrouve ainsi un remboursement émis
   *  mais jamais écrit (`syncExternalRefunds`). */
  stripeRefundId?: string | null;
}

/** Ce que Stripe a émis pour un remboursement de l'application, à passer à `recordRefund`. */
export type StripeRefundIds = { clawbackId: string | null; stripeRefundId: string | null };

/** Référence au grand-livre d'un remboursement émis par l'application. */
export function appRefundReference(reservationId: string, sale: SaleKind | undefined, stripeRefundId?: string | null) {
  const base = `${sale === 'overstay' ? OVERSTAY_REF : 'RES-'}${reservationId.slice(0, 8)}`;
  return stripeRefundId ? `${base}/${stripeRefundId}` : base;
}

/**
 * Lot M : verrouille la commission d'une vente puis son lot de versement jusqu'à la fin de
 * la transaction — même ordre que `processPayout` et `runPayouts` (lot, commission,
 * pénalité : le lot est lu sans verrou, verrouillé, puis la commission ; si un lot a été
 * rattaché entre les deux, il est verrouillé à son tour). Sans cela, un lot créé ou
 * passé « processing » pendant l'appel Stripe virait l'ancien montant à l'hôte.
 * À relire ensuite (`load`) : l'état lu avant n'est plus sûr.
 */
export async function lockSaleRows(tx: Prisma.TransactionClient, commissionId: string | null | undefined) {
  if (!commissionId) return;
  const before = await tx.$queryRaw<{ payout_id: string | null }[]>`
    SELECT payout_id FROM commissions WHERE id = ${commissionId}::uuid`;
  const first = before[0]?.payout_id ?? null;
  if (first) await tx.$queryRaw`SELECT id FROM payouts WHERE id = ${first}::uuid FOR UPDATE`;
  const locked = await tx.$queryRaw<{ payout_id: string | null }[]>`
    SELECT payout_id FROM commissions WHERE id = ${commissionId}::uuid FOR UPDATE`;
  const now = locked[0]?.payout_id ?? null;
  if (now && now !== first) await tx.$queryRaw`SELECT id FROM payouts WHERE id = ${now}::uuid FOR UPDATE`;
}

/**
 * Le montant d'un lot est figé au rattachement : une commission dont le montant change (ou
 * qui est gelée) ne doit pas y rester, sinon le lot verserait l'ancien montant. On la
 * détache d'un lot pas encore versé (le lot suivant reprendra ce qui reste dû) et on
 * recalcule le lot ; vide, il est annulé. L'appelant tient les lignes de la commission et
 * du lot (`lockSaleRows`, Lot M) : le lot ne peut pas passer « processing » entre-temps.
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
  // Lot T : état de la réservation relu dans la transaction de l'appelant (qui la tient sous
  // verrou) — vélo déposé, frais d'annulation déjà classés.
  const current = overstay
    ? null
    : await tx.reservation.findUnique({ where: { id: reservation.id }, select: { status: true } });
  // Lot T : après une annulation, ce que la plateforme garde est classé en frais d'annulation ;
  // un remboursement suivant (admin, litige, Stripe) le reprend de ce compte, pas de la
  // commission (avant : commission négative et frais gonflés, total juste mais comptes faux).
  const fromCancellationFee = input.fromCancellationFee || (!cancellation && current?.status === 'cancelled');
  const reservationData: Prisma.ReservationUpdateInput = {};
  if (overstay) {
    // Le dépassement remboursé ne touche ni la réservation ni son paiement.
    if (refund > 0) reservationData.overstayStatus = left === 0 ? 'refunded' : 'partially_refunded';
  } else {
    if (refund > 0) reservationData.paymentStatus = left === 0 ? 'refunded' : 'partially_refunded';
    // Lot T : remboursée en entier pendant le dépôt, la réservation reste « en cours » — le vélo
    // est là, il doit pouvoir sortir (check-out), occuper sa place et compter un dépassement.
    // Lot Y : une réservation terminée le reste aussi — le service a été rendu ; la réécrire
    // « annulée » faussait l'historique, les statistiques de l'hôte et le rattachement d'un
    // dépassement. Seule une réservation pas encore commencée devient annulée.
    if (cancellation || (left === 0 && (current?.status === 'pending' || current?.status === 'confirmed'))) {
      reservationData.status = 'cancelled';
    }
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
      reference: input.reference ?? appRefundReference(reservation.id, input.sale, input.stripeRefundId),
      description,
      ownerId: c?.ownerId ?? null,
      reservationId: reservation.id,
    },
    [
      { account: 'refund', amount: refund },
      ...(fromCancellationFee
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

/** Réservation remboursable par l'application : ce que `refundReservation` relit sous verrou. */
export type RefundableReservation = RefundInput['reservation'] & {
  status: string;
  paymentStatus: string;
  paymentIntentId: string | null;
  passId: string | null;
  /** Facture d'abonnement d'une période de pass (son paiement, Lot AM). */
  stripeInvoiceId?: string | null;
};

/**
 * Lot AM : PaymentIntent qui a réglé la facture d'une période de pass — c'est lui que la
 * rétractation rembourse (la réservation-période n'a pas de PaymentIntent propre).
 */
async function invoicePaymentIntent(stripe: NonNullable<ReturnType<typeof getStripe>>, invoiceId: string | null | undefined) {
  if (!invoiceId) return null;
  try {
    const list = await stripe.invoicePayments.list({ invoice: invoiceId, limit: 1 });
    const pi = list.data[0]?.payment?.payment_intent;
    return typeof pi === 'string' ? pi : (pi?.id ?? null);
  } catch {
    throw new ApiError(502, 'Stripe ne répond pas : réessayez dans un instant');
  }
}

/**
 * Une période de pass est payée par la facture de l'abonnement, pas par un PaymentIntent de
 * la réservation : l'application n'a rien à rembourser sur elle (le pass se résilie). Un
 * remboursement fait dans Stripe sur la facture est écrit par la synchronisation (`stripeSync.ts`).
 */
export function assertNotPassPeriod(r: { passId: string | null }) {
  if (r.passId) {
    throw new ApiError(
      409,
      "Une période de pass ne se rembourse pas ici : elle est réglée par la facture de l'abonnement (résiliez le pass, ou remboursez la facture dans Stripe)",
    );
  }
}

/**
 * Lot Q : le remboursement a échoué après la reprise de la part hôte — la reprise est rendue
 * aussitôt (l'hôte ne perd rien pour un remboursement qui n'a pas eu lieu). Si Stripe refuse
 * aussi ce retour, il est tracé et signalé : la reprise orpheline sera retrouvée et rendue au
 * prochain essai (`clawbackOwnerShare`), sinon à traiter à la main.
 */
export async function giveBackClawback(r: RefundInput['reservation'], refund: number, rule: RefundRule, reversalId: string) {
  const c = r.commission!;
  const transferId = c.payout!.stripeTransferId!;
  const { ownerCut } = splitRefund(Number(c.platformAmount), Number(c.ownerPayoutAmount), refund, rule);
  try {
    const transfer = await returnClawback({ transferId, id: reversalId, amount: cents(ownerCut), ownerId: c.ownerId });
    await recordAudit({
      actorId: null,
      action: 'payment.clawback_returned',
      targetType: 'reservation',
      targetId: r.id,
      metadata: { reversal: reversalId, transfer, amount: round2(ownerCut) },
    });
  } catch (err) {
    logger.error('payment.clawback_return_failed', {
      reservation_id: r.id,
      reversal: reversalId,
      error: err instanceof Error ? err.message : String(err),
    });
    await recordAudit({
      actorId: null,
      action: 'payment.clawback_unreturned',
      targetType: 'reservation',
      targetId: r.id,
      metadata: { reversal: reversalId, amount: round2(ownerCut) },
    });
  }
}

/** Lot AB : message d'un remboursement Stripe dont le résultat est inconnu (réessayer). */
export const REFUND_OUTCOME_UNKNOWN_MESSAGE =
  'Résultat du remboursement Stripe inconnu (Stripe ne répond pas) : réessayez dans quelques minutes, aucun second remboursement ne sera émis';

/** Marque d'une transaction de remboursement à valider sans écriture (résultat inconnu). */
export const REFUND_OUTCOME_UNKNOWN = Symbol('refund_outcome_unknown');

/**
 * Lot AB : l'appel `stripe.refunds.create` a échoué après la reprise de la part hôte.
 *
 * - Refus **certain** (4xx) : rien n'a été remboursé, la reprise est rendue (Lot Q) ; 502.
 * - Résultat **inconnu** (délai, 409, 429, 5xx — `stripeOutcomeUnknown`) : le remboursement a
 *   pu passer. Rendre la reprise aurait laissé l'hôte payé et le cycliste remboursé. Elle est
 *   gardée et inscrite (`pending_clawbacks`, dans la transaction de l'appelant, qui doit être
 *   validée : il renvoie `REFUND_OUTCOME_UNKNOWN`, puis répond 502). Un nouvel essai retombe
 *   sur la même reprise et la même clé de remboursement ; sinon `resolvePendingClawbacks`
 *   (tâche des rappels) la tranche après le délai de grâce.
 */
export async function keepOrGiveBackClawback(
  tx: Prisma.TransactionClient,
  err: unknown,
  args: { reservationId: string; sale: SaleKind; input: RefundInput['reservation']; refund: number; rule: RefundRule; clawbackId: string | null },
): Promise<typeof REFUND_OUTCOME_UNKNOWN> {
  if (!stripeOutcomeUnknown(err)) {
    if (args.clawbackId) await giveBackClawback(args.input, args.refund, args.rule, args.clawbackId);
    throw new ApiError(502, 'Le remboursement Stripe a échoué');
  }
  logger.warn('payment.refund_outcome_unknown', {
    reservation_id: args.reservationId,
    sale: args.sale,
    clawback: args.clawbackId,
    error: err instanceof Error ? err.message : String(err),
  });
  if (!args.clawbackId) throw new ApiError(502, REFUND_OUTCOME_UNKNOWN_MESSAGE);
  const c = args.input.commission!;
  const { ownerCut } = splitRefund(Number(c.platformAmount), Number(c.ownerPayoutAmount), args.refund, args.rule);
  await tx.pendingClawback.upsert({
    where: { reversalId: args.clawbackId },
    create: {
      reservationId: args.reservationId,
      commissionId: c.id,
      sale: args.sale,
      transferId: c.payout!.stripeTransferId!,
      reversalId: args.clawbackId,
      amount: round2(ownerCut),
    },
    update: {},
  });
  await recordAudit({
    actorId: null,
    action: 'payment.clawback_kept',
    targetType: 'reservation',
    targetId: args.reservationId,
    metadata: { reversal: args.clawbackId, amount: round2(ownerCut), sale: args.sale },
  });
  return REFUND_OUTCOME_UNKNOWN;
}

/** Verrou d'une réservation pour la durée de la transaction (mêmes clés que `stripeSync.ts`). */
export async function lockReservation(tx: Prisma.TransactionClient, reservationId: string) {
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${reservationId}))`;
}

/**
 * Seul chemin d'un remboursement de réservation émis par l'application (annulation, décision
 * de l'hôte, remboursement admin, litige, place relouée). Tout se fait sous le verrou de la
 * réservation, dans une seule transaction :
 *
 * 1. relecture (`load`) puis calcul du montant sur l'état frais (`plan`, qui refuse par
 *    `ApiError` ce qui n'est plus possible) — deux demandes simultanées sont donc servies
 *    l'une après l'autre, et la seconde voit la première ;
 * 2. garde du lot en cours de virement, refus d'une période de pass ;
 * 3. reprise de la part hôte déjà versée (P1-14), puis remboursement Stripe dont la clé
 *    d'idempotence dérive de l'état (reste acquis, montant) : si l'écriture échoue après
 *    Stripe, un nouvel essai retombe sur le même remboursement au lieu d'en émettre un second ;
 * 4. écriture (`write`, qui appelle `recordRefund`) dans la même transaction.
 *
 * Avec Stripe, une réservation payée sans PaymentIntent n'est jamais « remboursée » au seul
 * grand-livre : 409, traitement manuel.
 */
export async function refundReservation<R extends RefundableReservation, T>(opts: {
  reservationId: string;
  load: (tx: Prisma.TransactionClient) => Promise<R | null>;
  plan: (r: R, tx: Prisma.TransactionClient) => Promise<{ refund: number; rule: RefundRule }> | { refund: number; rule: RefundRule };
  write: (tx: Prisma.TransactionClient, r: R, refund: number, stripeIds: StripeRefundIds) => Promise<T>;
  /** Préfixe de la clé d'idempotence Stripe (défaut `refund`), pour séparer deux usages. */
  key?: string;
  /**
   * Lot AM : rétractation d'un pass — seul usage qui rembourse une période de pass, sur le
   * paiement de sa facture d'abonnement. Toute autre voie reste refusée (`assertNotPassPeriod`).
   */
  passPeriod?: boolean;
}): Promise<T> {
  const out = await prisma.$transaction(
    async (tx): Promise<T | typeof REFUND_OUTCOME_UNKNOWN> => {
      await lockReservation(tx, opts.reservationId);
      const first = await opts.load(tx);
      if (!first) throw new ApiError(404, 'Réservation introuvable');
      // Lot M : commission et lot tenus jusqu'à l'écriture, puis relecture sur l'état frais.
      await lockSaleRows(tx, first.commission?.id);
      const r = first.commission ? await opts.load(tx) : first;
      if (!r) throw new ApiError(404, 'Réservation introuvable');
      if (!opts.passPeriod) assertNotPassPeriod(r);
      else if (!r.passId) throw new Error('passPeriod réservé aux périodes de pass');
      const { refund, rule } = await opts.plan(r, tx);
      assertRefundable(r);
      const stripe = getStripe();
      const paymentIntentId =
        r.paymentIntentId ?? (opts.passPeriod && stripe && refund > 0 ? await invoicePaymentIntent(stripe, r.stripeInvoiceId) : null);
      if (stripe && refund > 0 && !paymentIntentId) {
        // Lot Q : vérifié avant la reprise — sinon la part de l'hôte partait sans remboursement.
        throw new ApiError(409, 'Aucun paiement Stripe connu pour cette réservation : remboursement à traiter manuellement');
      }
      const clawbackId = await clawbackOwnerShare(r, refund, rule);
      let stripeRefundId: string | null = null;
      if (stripe && refund > 0) {
        try {
          const created = await stripe.refunds.create(
            { payment_intent: paymentIntentId!, amount: cents(refund), metadata: APP_REFUND_METADATA },
            { idempotencyKey: `${opts.key ?? 'refund'}_${r.id}_${cents(acquiredAmount(r))}_${cents(refund)}` },
          );
          stripeRefundId = created?.id ?? null;
        } catch (err) {
          return keepOrGiveBackClawback(tx, err, { reservationId: r.id, sale: 'booking', input: r, refund, rule, clawbackId });
        }
      }
      return opts.write(tx, r, refund, { clawbackId, stripeRefundId });
    },
    // L'appel Stripe se fait sous le verrou : laisser le temps au réseau.
    { maxWait: 10_000, timeout: 60_000 },
  );
  // Lot AB : reprise gardée et inscrite (transaction validée) ; le remboursement reste à confirmer.
  if (out === REFUND_OUTCOME_UNKNOWN) throw new ApiError(502, REFUND_OUTCOME_UNKNOWN_MESSAGE);
  return out;
}
