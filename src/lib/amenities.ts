import {
  BatteryCharging,
  Bath,
  Cctv,
  Dot,
  Lock,
  ShowerHead,
  Umbrella,
  Wifi,
  Wrench,
  Zap,
  type LucideIcon,
} from 'lucide-react';

/**
 * Correspondance équipement → pictogramme.
 *
 * Les équipements sont stockés en base comme des CHAÎNES LIBRES, saisies via la
 * liste de `OwnerConciergeForm`. Rien ne garantit qu'une valeur d'aujourd'hui
 * existera demain : cette table couvre les onze valeurs proposées par le
 * formulaire, et tout le reste retombe sur une puce neutre plutôt que de
 * disparaître. N'en fais pas une énumération TypeScript : elle décrirait une
 * contrainte que la base n'a pas.
 */
const ICONS: Record<string, LucideIcon> = {
  'Surveillance 24/7': Cctv,
  'Casiers sécurisés': Lock,
  Casiers: Lock,
  'Station de réparation': Wrench,
  'Gonflage gratuit': Wrench,
  Vestiaires: Bath,
  Douches: ShowerHead,
  'WiFi gratuit': Wifi,
  'Abri couvert': Umbrella,
  'Accès électricité': Zap,
  'Recharge vélo électrique': BatteryCharging,
};

/**
 * Lot X — équipements qu'un hôte peut cocher. Le serveur n'accepte que cette liste
 * (`server/src/amenities.ts`, `SITE_AMENITIES`) : la modifier des deux côtés,
 * sinon `amenities.test.ts` échoue.
 */
export const AMENITY_OPTIONS = [
  'Surveillance 24/7',
  'Casiers sécurisés',
  'Station de réparation',
  'Gonflage gratuit',
  'Vestiaires',
  'Douches',
  'Casiers',
  'WiFi gratuit',
  'Abri couvert',
  'Accès électricité',
  'Recharge vélo électrique',
] as const;

export const amenityIcon = (amenity: string): LucideIcon => ICONS[amenity] ?? Dot;
