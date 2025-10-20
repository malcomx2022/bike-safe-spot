import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import Navigation from "@/components/Navigation";
import HeroHome from "@/components/home/HeroHome";
import FeaturesSection from "@/components/home/FeaturesSection";
import HowItWorksSection from "@/components/home/HowItWorksSection";
import StatsSection from "@/components/home/StatsSection";
import MapSection from "@/components/MapSection";

const Index = () => {
  const { user, loading, userRole } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (!loading && !user) {
      navigate('/auth');
    }
  }, [user, loading, navigate]);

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

  if (!user) {
    return null;
  }

  const userType = userRole === 'admin' ? 'admin' : userRole === 'owner' ? 'owner' : 'user';

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType={userType} />
      <HeroHome userType={userType} />
      <FeaturesSection userType={userType} />
      <HowItWorksSection userType={userType} />
      <StatsSection />
      <div id="map-section">
        <MapSection userType={userType} />
      </div>
    </div>
  );
};

export default Index;
