// Sans dépendance : `src/lib/amenities.test.ts` (front) l'importe pour comparer les listes.
/**
 * Lot X — équipements proposés aux hôtes (copie de `AMENITIES_OPTIONS`,
 * `src/pages/OwnerConciergeForm.tsx` ; `src/lib/amenities.test.ts` compare les deux listes).
 *
 * Les équipements s'affichent sur la fiche publique et la carte, mais ne passent pas par la
 * modération (P1-12) : un texte libre y était publié sans relecture et sans limite de taille.
 * Une fiche n'en reçoit donc plus que de cette liste. Une valeur déjà présente sur la fiche
 * (ancienne saisie) reste acceptée telle quelle ; l'admin modère sans cette limite.
 */
export const SITE_AMENITIES = [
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
