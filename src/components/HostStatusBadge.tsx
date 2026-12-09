import { Badge } from '@/components/ui/badge';
import type { HostStatus } from '@/lib/apiTypes';
import { HOST_STATUS_LABELS, HOST_STATUS_NOTES, HOST_STATUS_UNKNOWN_NOTE } from '@/lib/hostStatus';

/**
 * Lot AL (D3) : qualité de l'hôte. Compact dans la liste, avec la mention légale sur la fiche.
 * Sans déclaration (`null`), la liste n'affiche rien et la fiche le dit.
 */
export default function HostStatusBadge({ status, withNote = false }: { status: HostStatus | null | undefined; withNote?: boolean }) {
  if (!status) {
    return withNote ? <p className="text-xs text-muted-foreground">{HOST_STATUS_UNKNOWN_NOTE}</p> : null;
  }
  const badge = (
    <Badge variant="outline" className={status === 'professional' ? 'bg-bike-green/10 text-bike-green border-bike-green/20' : 'bg-secondary/50'}>
      {HOST_STATUS_LABELS[status]}
    </Badge>
  );
  if (!withNote) return badge;
  return (
    <div className="space-y-1">
      {badge}
      <p className="text-xs text-muted-foreground">{HOST_STATUS_NOTES[status]}</p>
    </div>
  );
}
