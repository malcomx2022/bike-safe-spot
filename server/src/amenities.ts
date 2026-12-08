import { ApiError } from './http.js';
import { SITE_AMENITIES } from './amenityOptions.js';

export { SITE_AMENITIES };

/** Taille d'une valeur et nombre de valeurs, admin compris. */
export const AMENITY_MAX_LENGTH = 60;
export const AMENITIES_MAX = 20;

export function assertKnownAmenities(
  amenities: string[],
  user: { role: string },
  current: string[] = [],
): void {
  if (user.role === 'admin') return;
  const unknown = amenities.filter((a) => !(SITE_AMENITIES as readonly string[]).includes(a) && !current.includes(a));
  if (unknown.length > 0) {
    throw new ApiError(400, 'Équipement inconnu : choisissez dans la liste proposée');
  }
}
