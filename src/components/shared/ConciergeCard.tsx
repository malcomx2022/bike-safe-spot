import type { ReactNode } from 'react';
import { MapPin } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import RatingDisplay from '@/components/RatingDisplay';
import { formatMoney } from '@/lib/money';
import { cn } from '@/lib/utils';
import { AmenityIcon } from './AmenityIcon';

export interface ConciergeCardData {
  id: string;
  name: string;
  city: string;
  address: string;
  hourly_rate: number;
  amenities: string[];
  images: string[];
}

interface ConciergeCardProps {
  concierge: ConciergeCardData;
  /**
   * Places libres sur le créneau demandé, telles que le serveur les compte.
   * `undefined` : aucun créneau choisi, la question ne se pose pas encore.
   * `null` : le décompte n'a pas pu être obtenu — ce n'est PAS zéro, et l'écrire
   * « complet » ferait disparaître une conciergerie disponible (cf. le
   * commentaire de `useAvailabilities`).
   */
  availableCount?: number | null;
  rating?: number;
  reviewCount?: number;
  /** Actions de la carte : « Réserver », « Voir la fiche »… */
  actions?: ReactNode;
  className?: string;
}

/**
 * Vignette d'une conciergerie, dans les résultats de recherche et sur la carte.
 *
 *   <ConciergeCard
 *     concierge={c}
 *     availableCount={counts?.[c.id]}
 *     rating={c.average_rating}
 *     actions={<Button onClick={() => open(c)}>Réserver</Button>}
 *   />
 *
 * Purement présentationnelle : les places libres viennent du hook
 * `useAvailabilities` que la page appelle déjà pour toute la liste — une carte
 * qui ouvrirait son propre flux multiplierait les connexions par le nombre de
 * résultats et bloquerait le navigateur.
 *
 * Au survol, le bord gauche s'allume en bande réfléchissante et la carte
 * s'élève de 2px : c'est l'orchestration prévue par la DA pour ces cartes.
 */
export function ConciergeCard({
  concierge,
  availableCount,
  rating,
  reviewCount,
  actions,
  className,
}: ConciergeCardProps) {
  const cover = concierge.images?.[0];

  return (
    <Card
      className={cn(
        'group relative overflow-hidden transition-transform hover:-translate-y-0.5',
        className,
      )}
    >
      {/* Bande réfléchissante au bord gauche, révélée au survol. `aria-hidden` :
          c'est une réponse au pointeur, elle ne porte aucune information. */}
      <span
        aria-hidden="true"
        className="bande-reflechissante absolute inset-y-0 left-0 !h-full w-1.5 opacity-0 transition-opacity group-hover:opacity-100"
      />

      {cover ? (
        <img
          src={cover}
          alt=""
          aria-hidden="true"
          className="h-40 w-full object-cover"
          loading="lazy"
        />
      ) : (
        <div className="h-40 w-full bg-muted" aria-hidden="true" />
      )}

      <CardContent className="space-y-3 pt-4">
        <div className="space-y-1">
          <h3 className="font-display text-lg font-bold leading-tight">{concierge.name}</h3>
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="truncate">
              {concierge.address}, {concierge.city}
            </span>
          </p>
        </div>

        {rating != null && rating > 0 && (
          <RatingDisplay rating={rating} totalReviews={reviewCount} size="sm" />
        )}

        <div className="flex items-baseline justify-between gap-3">
          <p className="text-sm">
            <span className="font-mono text-base font-medium">
              {formatMoney(concierge.hourly_rate)}
            </span>
            <span className="text-muted-foreground"> / heure</span>
          </p>
          <Availability count={availableCount} />
        </div>

        {concierge.amenities?.length > 0 && (
          <ul className="flex flex-wrap gap-3">
            {concierge.amenities.slice(0, 4).map((amenity) => (
              <li key={amenity}>
                <AmenityIcon amenity={amenity} />
              </li>
            ))}
            {concierge.amenities.length > 4 && (
              <li className="text-sm text-muted-foreground">
                +{concierge.amenities.length - 4}
              </li>
            )}
          </ul>
        )}

        {actions && <div className="flex gap-2 pt-1">{actions}</div>}
      </CardContent>
    </Card>
  );
}

/**
 * Le décompte de places, dans le vocabulaire de l'utilisateur. Trois cas bien
 * distincts, dont le troisième est celui qu'on oublie : décompte inconnu.
 */
function Availability({ count }: { count?: number | null }) {
  if (count === undefined) return null;

  if (count === null) {
    return <span className="text-sm text-muted-foreground">Disponibilité à confirmer</span>;
  }

  if (count === 0) {
    return <span className="text-sm font-medium text-statut-alerte">Complet sur ce créneau</span>;
  }

  return (
    <span className="text-sm font-medium text-statut-succes">
      {count} place{count > 1 ? 's' : ''} libre{count > 1 ? 's' : ''}
    </span>
  );
}
