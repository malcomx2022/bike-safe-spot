import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth, type Role } from '@/hooks/useAuth';

interface ProtectedRouteProps {
  /** Rôles admis ; absent = toute personne connectée. */
  roles?: Role[];
  children: ReactNode;
}

/**
 * Garde unique des routes réservées (Q-4), montée dans `App.tsx`.
 *
 * - pendant la lecture de la session : un indicateur de chargement, jamais de redirection
 *   (un rechargement de page ne doit pas renvoyer une personne connectée à l'accueil) ;
 * - sans session : `/auth` pour une page de compte, l'accueil pour une page de rôle
 *   (comportement que chaque page appliquait déjà) ;
 * - mauvais rôle : l'accueil.
 *
 * Le serveur reste juge (`requireRole`) : cette garde évite seulement d'afficher une page
 * dont toutes les requêtes seraient refusées. `/acces` et `/controle` n'en ont pas : ils
 * fonctionnent hors ligne, sans session relue.
 */
export default function ProtectedRoute({ roles, children }: ProtectedRouteProps) {
  const { user, userRole, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center" role="status" aria-label="Chargement…">
        <div className="w-10 h-10 border-4 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }
  if (!user) return <Navigate to={roles ? '/' : '/auth'} replace />;
  if (roles && (!userRole || !roles.includes(userRole))) return <Navigate to="/" replace />;
  return <>{children}</>;
}
