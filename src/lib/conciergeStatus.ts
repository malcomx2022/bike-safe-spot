import type { ConciergeDTO } from '@/lib/apiTypes';
import { knownStatuses, statusClass, statusLabel } from './status';

/**
 * État réel d'une fiche du point de vue du propriétaire : « est-elle visible
 * des cyclistes ? ». Le listing public exige `approval_status === 'approved'`
 * ET `is_active` (server/src/routes/concierges.ts) — n'afficher que `is_active`
 * laissait croire qu'une fiche en attente ou refusée était en ligne.
 *
 * La dérivation de l'état reste ici : c'est une règle de lecture du produit.
 * Seuls les libellés et les couleurs sont partis dans `src/lib/status.ts`.
 */
export type ConciergeState = 'online' | 'pending' | 'rejected' | 'disabled';

export function conciergeState(
  concierge: Pick<ConciergeDTO, 'approval_status' | 'is_active'>,
): ConciergeState {
  if (concierge.approval_status === 'rejected') return 'rejected';
  if (concierge.approval_status !== 'approved') return 'pending';
  return concierge.is_active ? 'online' : 'disabled';
}

export const CONCIERGE_STATE_LABELS = Object.fromEntries(
  knownStatuses('concierge').map((s) => [s, statusLabel('concierge', s)]),
) as Record<ConciergeState, string>;

/**
 * Ce que l'état implique concrètement pour le propriétaire. Ces phrases n'ont
 * pas leur place dans la table des statuts : elles s'adressent à un rôle précis
 * et n'existent que sur les écrans propriétaire.
 */
export const CONCIERGE_STATE_HINTS: Record<ConciergeState, string> = {
  online: 'Visible des cyclistes et réservable.',
  pending: "Invisible des cyclistes tant que notre équipe ne l'a pas validée.",
  rejected: 'Corrigez la fiche puis soumettez-la à nouveau.',
  disabled: 'Vous l’avez retirée des recherches ; réactivez-la pour la remettre en ligne.',
};

export const conciergeStateLabel = (c: Parameters<typeof conciergeState>[0]) =>
  statusLabel('concierge', conciergeState(c));

export const conciergeStateClass = (c: Parameters<typeof conciergeState>[0]) =>
  statusClass('concierge', conciergeState(c));
