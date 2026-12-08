import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import type { PassDTO } from '@/lib/apiTypes';

const day = (iso: string) => format(new Date(iso), 'd MMMM yyyy', { locale: fr });

/**
 * Lot Z : ce que la résiliation fait vraiment (`cancelPass`). Seule une demande jamais payée
 * (`pending`) s'annule tout de suite ; un pass actif ou impayé (`past_due`) s'arrête en fin de
 * période — pour un impayé, la facture en attente peut encore être prélevée d'ici là.
 */
export function cancelNotice(p: Pick<PassDTO, 'status' | 'ends_at'>): string {
  if (p.status === 'pending') return 'La demande est annulée tout de suite, sans prélèvement.';
  const end = p.ends_at ? `le ${day(p.ends_at)}` : 'à la fin de la période en cours';
  if (p.status === 'past_due') {
    return `Le pass ne sera plus renouvelé et s’arrête ${end}. La facture impayée de la période en cours reste due : elle peut encore être prélevée d’ici là, et l’accès revient alors jusqu’à cette date.`;
  }
  return `Il reste valable jusqu’à la fin de la période payée (${end}), puis n’est plus prélevé.`;
}

/** Message après la résiliation, selon l'état renvoyé par le serveur. */
export function cancelledNotice(p: Pick<PassDTO, 'status' | 'ends_at'>): string {
  if (p.status === 'cancelled' || !p.ends_at) return 'Aucun prélèvement ne sera effectué.';
  if (p.status === 'past_due') return `Il ne sera plus renouvelé. La facture impayée peut encore être réglée jusqu’au ${day(p.ends_at)}.`;
  return `Il reste valable jusqu’au ${day(p.ends_at)}.`;
}
