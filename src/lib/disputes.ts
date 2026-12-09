import type { DisputeDTO } from '@/lib/apiTypes';

/**
 * Ce qui reste payé sur la réservation (Lot O) : le serveur arbitre sur ce reste
 * (`acquired_amount`), pas sur le montant initial. Repli sur `total_amount` si un
 * ancien serveur ne le sert pas encore.
 */
export function refundableAmount(d: DisputeDTO): number {
  const r = d.reservations;
  if (!r) return 0;
  return Number(r.acquired_amount ?? r.total_amount ?? 0);
}

export const PASS_PERIOD_REFUND_BLOCKED =
  "Période de pass : elle ne se rembourse pas ici (réglée par la facture de l'abonnement). Résiliez le pass ou remboursez la facture dans Stripe, puis clôturez le litige par « Rejeter » avec votre décision.";

/**
 * Le serveur accepte un remboursement sur une réservation payée ou déjà remboursée
 * en partie (P1-10), plafonné à ce qui reste payé. Seul un état sans reste à rendre
 * bloque le bouton (avant le Lot O, un remboursement partiel le bloquait à tort).
 */
export function refundBlockedReason(d: DisputeDTO): string | null {
  // Lot AI (F3) : une période de pass est réglée par la facture de l'abonnement — le serveur
  // refuse tout remboursement dans l'application (409, `assertNotPassPeriod`).
  if (d.reservations?.pass_id) return PASS_PERIOD_REFUND_BLOCKED;
  const status = d.reservations?.payment_status;
  if (!status) return null;
  if (status === 'refunded') return 'Cette réservation a déjà été intégralement remboursée.';
  if (status !== 'paid' && status !== 'partially_refunded') {
    return "Cette réservation n'est pas dans un état remboursable.";
  }
  if (d.reservations?.acquired_amount != null && !(refundableAmount(d) > 0)) {
    return 'Il ne reste rien de payé sur cette réservation.';
  }
  return null;
}

/**
 * Lot U : le cycliste peut ouvrir un litige sur toute réservation payée, y compris remboursée
 * en partie ou annulée avec frais retenus — même règle que `POST /disputes`. Le bouton était
 * masqué dans ces deux cas, alors qu'ils sont précisément ceux qu'on conteste.
 */
export function canOpenDispute(r: { payment_status: string }): boolean {
  return r.payment_status === 'paid' || r.payment_status === 'partially_refunded';
}
