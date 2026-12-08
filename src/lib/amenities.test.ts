import { describe, it, expect } from 'vitest';
import { AMENITY_OPTIONS, amenityIcon } from './amenities';
// La liste du serveur n'a aucune dépendance : on l'importe telle quelle pour comparer.
import { SITE_AMENITIES } from '../../server/src/amenityOptions';
import { Dot } from 'lucide-react';

describe('équipements (Lot X)', () => {
  it('le formulaire propose exactement ce que le serveur accepte', () => {
    expect([...AMENITY_OPTIONS]).toEqual([...SITE_AMENITIES]);
  });

  it('chaque équipement proposé a son pictogramme', () => {
    for (const a of AMENITY_OPTIONS) expect(amenityIcon(a)).not.toBe(Dot);
  });
});
