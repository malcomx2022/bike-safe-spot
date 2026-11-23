import { amenityIcon } from '@/lib/amenities';
import { cn } from '@/lib/utils';

interface AmenityIconProps {
  /** La chaîne stockée en base, telle quelle. */
  amenity: string;
  /** Affiche le libellé à côté du pictogramme. Sans lui, le nom reste lisible aux lecteurs d'écran. */
  withLabel?: boolean;
  className?: string;
}

/**
 * Pictogramme d'un équipement.
 *
 *   <AmenityIcon amenity="Surveillance 24/7" />
 *   <AmenityIcon amenity={a} withLabel />
 *
 * La correspondance vit dans `src/lib/amenities.ts` — une valeur inconnue reçoit
 * une puce neutre plutôt que de disparaître de la fiche.
 */
export function AmenityIcon({ amenity, withLabel = false, className }: AmenityIconProps) {
  const Icon = amenityIcon(amenity);

  // Sans libellé visible, le pictogramme seul ne dit rien : il porte alors le nom
  // de l'équipement comme texte accessible, faute de quoi la liste d'équipements
  // serait muette pour un lecteur d'écran.
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-sm', className)}>
      <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      {withLabel ? <span>{amenity}</span> : <span className="sr-only">{amenity}</span>}
    </span>
  );
}
