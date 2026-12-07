import { Link, useLocation } from "react-router-dom";
import Navigation from "@/components/Navigation";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";

/**
 * Lot O : page introuvable en français, avec le menu, le lien d'évitement et le repère
 * `<main id="contenu">` comme toutes les pages. Navigation interne par `Link` (une ancre
 * rechargeait toute l'application). Plus de `console.error` : une adresse erronée n'est
 * pas une erreur de l'application.
 */
const NotFound = () => {
  const location = useLocation();
  const { userRole } = useAuth();

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType={userRole || "user"} />
      <main id="contenu" className="container mx-auto px-4 py-16 flex flex-col items-center text-center">
        <p className="text-5xl font-bold text-muted-foreground mb-4" aria-hidden="true">404</p>
        <h1 className="text-2xl font-bold mb-2">Page introuvable</h1>
        <p className="text-muted-foreground mb-6 max-w-md">
          L'adresse <span className="font-mono break-all">{location.pathname}</span> ne correspond à
          aucune page. Elle a peut-être été déplacée, ou le lien est incomplet.
        </p>
        <Button asChild>
          <Link to="/">Retour à l'accueil</Link>
        </Button>
      </main>
    </div>
  );
};

export default NotFound;
