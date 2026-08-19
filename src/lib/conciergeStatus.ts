import type { ConciergeDTO } from '@/lib/apiTypes';

/**
 * État réel d'une fiche du point de vue du propriétaire : « est-elle visible
 * des cyclistes ? ». Le listing public exige `approval_status === 'approved'`
 * ET `is_active` (server/src/routes/concierges.ts) — n'afficher que `is_active`
 * laissait croire qu'une fiche en attente ou refusée était en ligne.
 */
export type ConciergeState = 'online' | 'pending' | 'rejected' | 'disabled';

export function conciergeState(
  concierge: Pick<ConciergeDTO, 'approval_status' | 'is_active'>,
): ConciergeState {
  if (concierge.approval_status === 'rejected') return 'rejected';
  if (concierge.approval_status !== 'approved') return 'pending';
  return concierge.is_active ? 'online' : 'disabled';
}

export const CONCIERGE_STATE_LABELS: Record<ConciergeState, string> = {
  online: 'En ligne',
  pending: 'En attente de validation',
  rejected: 'Refusée',
  disabled: 'Désactivée',
};

export const CONCIERGE_STATE_HINTS: Record<ConciergeState, string> = {
  online: 'Visible des cyclistes et réservable.',
  pending: "Invisible des cyclistes tant que notre équipe ne l'a pas validée.",
  rejected: 'Corrigez la fiche puis soumettez-la à nouveau.',
  disabled: 'Vous l’avez retirée des recherches ; réactivez-la pour la remettre en ligne.',
};

const CLASSES: Record<ConciergeState, string> = {
  online: 'bg-bike-green/10 text-bike-green border-bike-green/20',
  pending: 'bg-yellow-500/10 text-yellow-700 border-yellow-500/20',
  rejected: 'bg-destructive/10 text-destructive border-destructive/20',
  disabled: 'bg-muted text-muted-foreground border-border',
};

export const conciergeStateLabel = (c: Parameters<typeof conciergeState>[0]) =>
  CONCIERGE_STATE_LABELS[conciergeState(c)];

export const conciergeStateClass = (c: Parameters<typeof conciergeState>[0]) =>
  CLASSES[conciergeState(c)];
