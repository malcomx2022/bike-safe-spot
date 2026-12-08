import type { ReservationDTO } from '@/lib/apiTypes';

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
