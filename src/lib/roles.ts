// Libellés utilisateur des rôles renvoyés par l'API. Le rôle circule en anglais
// dans le contrat (`cyclist` | `owner` | `admin`) et ne doit jamais s'afficher
// tel quel dans l'interface.
export const ROLE_LABELS: Record<string, string> = {
  cyclist: 'Cycliste',
  owner: 'Propriétaire',
  admin: 'Administrateur',
};

export const roleLabel = (role?: string | null) =>
  (role && ROLE_LABELS[role]) || 'Utilisateur';

/** Les notifications de nouvelle réservation ne partent qu'au propriétaire. */
export const receivesOwnerNotifications = (role?: string | null) =>
  role === 'owner' || role === 'admin';
