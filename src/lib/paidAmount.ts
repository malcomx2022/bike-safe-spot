import type { CommissionDTO, ReservationDTO } from '@/lib/apiTypes';
import { formatMoney } from '@/lib/money';

/**
 * Lot Z (F5) : ce que le cycliste a réellement payé, une fois les remboursements déduits.
 * Le serveur sert `acquired_amount` (ce qui reste payé, Lot I) ; `total_amount` reste le
 * montant initial. Absent (réponse sans la vente) ⇒ on s'en tient au montant initial.
 */
export function paidBreakdown(r: Pick<ReservationDTO, 'total_amount' | 'payment_status' | 'acquired_amount'>) {
  const initial = Number(r.total_amount);
  if (r.payment_status !== 'partially_refunded' || r.acquired_amount == null) {
    return { initial, refunded: 0, net: initial, partial: false };
  }
  const net = Math.round(Number(r.acquired_amount) * 100) / 100;
  return { initial, refunded: Math.round((initial - net) * 100) / 100, net, partial: true };
}

/**
 * Lot AF (F3) : montant à afficher sur une ligne de réservation. Partiellement remboursée ⇒ le net
 * payé, avec le montant initial entre parenthèses ; sinon le montant initial.
 */
export function paidAmountLabel(r: Pick<ReservationDTO, 'total_amount' | 'payment_status' | 'acquired_amount'>): string {
  const paid = paidBreakdown(r);
  return paid.partial ? `${formatMoney(paid.net)} (réglé ${formatMoney(paid.initial)})` : formatMoney(paid.initial);
}

/**
 * Lot AF (F3) : ce que le cycliste a payé pour la vente d'une commission (réservation ou
 * dépassement). La commission porte les montants après remboursement partiel (plateforme +
 * hôte) ; une commission `refunded` garde ses montants d'origine ⇒ le montant initial.
 */
export function paidByCyclist(
  commission: Pick<CommissionDTO, 'kind' | 'status' | 'platform_amount' | 'owner_payout_amount'>,
  reservation: Pick<ReservationDTO, 'total_amount' | 'overstay_amount'>,
) {
  const initial = Number(commission.kind === 'overstay' ? (reservation.overstay_amount ?? 0) : reservation.total_amount);
  if (commission.status === 'refunded') return { initial, net: initial, partial: false };
  const net = Math.round((Number(commission.platform_amount) + Number(commission.owner_payout_amount)) * 100) / 100;
  return net < initial - 0.005 ? { initial, net, partial: true } : { initial, net: initial, partial: false };
}
