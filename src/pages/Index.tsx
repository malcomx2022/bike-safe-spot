import { useEffect } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import Navigation from "@/components/Navigation";
import Footer from "@/components/Footer";
import HeroHome from "@/components/home/HeroHome";
import FeaturesSection from "@/components/home/FeaturesSection";
import HowItWorksSection from "@/components/home/HowItWorksSection";
import NetworkSection from "@/components/home/NetworkSection";
import MapSection from "@/components/MapSection";

const Index = () => {
  const { user, loading, userRole } = useAuth();
  const { hash } = useLocation();

  // `/#map-section` (CTA de la page /pass) : React Router ne défile pas vers l'ancre.
  useEffect(() => {
    if (hash && !loading) document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: "smooth" });
  }, [hash, loading]);

  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-center">
          <div className="w-16 h-16 border-4 border-primary border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-muted-foreground">Chargement...</p>
        </div>
      </div>
    );
  }

  // Owners et admins ont leur propre espace de travail : la page d'accueil est
  // la vitrine publique / l'espace de recherche du cycliste.
  if (user && userRole === 'owner') return <Navigate to="/owner" replace />;
  if (user && userRole === 'admin') return <Navigate to="/admin" replace />;

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <Navigation userType="user" />
      <main id="contenu" className="flex-1">
        <HeroHome />
        <FeaturesSection />
        <HowItWorksSection />
        <NetworkSection />
        <div id="map-section">
          <MapSection />
        </div>
      </main>
      <Footer />
    </div>
  );
};

export default Index;
