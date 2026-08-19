// Libellés utilisateur des statuts renvoyés par l'API. Toute valeur écrite par
// le serveur doit figurer ici : sans correspondance, c'est la chaîne technique
// anglaise qui s'affiche dans l'interface.
//
// Cycle de vie côté serveur (server/src/routes/) :
//   pending -> (paiement) confirmed -> (check-in) in_progress -> (check-out) completed
//   cancelled possible depuis pending et confirmed
export const RESERVATION_STATUS_LABELS: Record<string, string> = {
  pending: 'En attente',
  confirmed: 'Confirmée',
  in_progress: 'En cours',
  completed: 'Terminée',
  cancelled: 'Annulée',
};

export const PAYMENT_STATUS_LABELS: Record<string, string> = {
  pending: 'Paiement en attente',
  paid: 'Payé',
  failed: 'Paiement échoué',
  refunded: 'Remboursé',
  // Écrit par la résolution partielle d'un litige (server/src/routes/disputes.ts).
  partially_refunded: 'Partiellement remboursé',
};

// Teintes alignées sur la palette du projet (cf. tailwind.config.ts).
const NEUTRAL = 'bg-muted text-muted-foreground border-border';

const RESERVATION_STATUS_CLASSES: Record<string, string> = {
  pending: 'bg-yellow-500/10 text-yellow-700 border-yellow-500/20',
  confirmed: 'bg-bike-green/10 text-bike-green border-bike-green/20',
  in_progress: 'bg-bike-blue/10 text-bike-blue border-bike-blue/20',
  completed: 'bg-secondary text-secondary-foreground border-border',
  cancelled: 'bg-destructive/10 text-destructive border-destructive/20',
};

const PAYMENT_STATUS_CLASSES: Record<string, string> = {
  pending: 'bg-yellow-500/10 text-yellow-700 border-yellow-500/20',
  paid: 'bg-bike-green/10 text-bike-green border-bike-green/20',
  failed: 'bg-destructive/10 text-destructive border-destructive/20',
  refunded: 'bg-bike-blue/10 text-bike-blue border-bike-blue/20',
  partially_refunded: 'bg-bike-blue/10 text-bike-blue border-bike-blue/20',
};

/** Un paiement encaissé, même partiellement remboursé ensuite. */
export const isSettledPayment = (status: string) =>
  status === 'paid' || status === 'refunded' || status === 'partially_refunded';

export const reservationStatusLabel = (status: string) =>
  RESERVATION_STATUS_LABELS[status] ?? status;

export const paymentStatusLabel = (status: string) =>
  PAYMENT_STATUS_LABELS[status] ?? status;

export const reservationStatusClass = (status: string) =>
  RESERVATION_STATUS_CLASSES[status] ?? NEUTRAL;

export const paymentStatusClass = (status: string) =>
  PAYMENT_STATUS_CLASSES[status] ?? NEUTRAL;

/** Regroupement utilisé par les onglets de « Mes réservations ». */
export type ReservationGroup = 'upcoming' | 'past' | 'cancelled';

export function reservationGroup(status: string): ReservationGroup {
  if (status === 'cancelled') return 'cancelled';
  if (status === 'completed') return 'past';
  return 'upcoming';
}
