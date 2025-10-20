import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { MapPin, Shield, Clock, TrendingUp, ChevronRight } from "lucide-react";
import heroImage from "@/assets/hero-bike-concierge.jpg";

interface HeroHomeProps {
  userType: 'user' | 'owner' | 'admin';
}

export default function HeroHome({ userType }: HeroHomeProps) {
  const scrollToMap = () => {
    document.getElementById('map-section')?.scrollIntoView({ behavior: 'smooth' });
  };

  const getHeroContent = () => {
    switch (userType) {
      case 'owner':
        return {
          badge: "Pour les propriétaires",
          title: "Transformez votre espace en conciergerie vélo",
          subtitle: "Générez des revenus passifs en offrant un service de garde de vélos sécurisé",
          primaryCta: "Devenir partenaire",
          stats: [
            { value: "300€", label: "Revenus moyens/mois" },
            { value: "95%", label: "Taux de satisfaction" },
            { value: "24h", label: "Activation rapide" }
          ]
        };
      case 'admin':
        return {
          badge: "Panneau administrateur",
          title: "Gérez votre réseau en temps réel",
          subtitle: "Supervisez les performances, analysez les données et optimisez votre réseau",
          primaryCta: "Accéder au dashboard",
          stats: [
            { value: "150+", label: "Conciergeries actives" },
            { value: "5K+", label: "Réservations/mois" },
            { value: "98%", label: "Disponibilité" }
          ]
        };
      default: // cyclist
        return {
          badge: "Stationnement sécurisé",
          title: "Stationnez votre vélo en toute sérénité",
          subtitle: "Trouvez et réservez un emplacement sécurisé près de chez vous en quelques clics",
          primaryCta: "Trouver une conciergerie",
          stats: [
            { value: "150+", label: "Emplacements" },
            { value: "5€/h", label: "À partir de" },
            { value: "24/7", label: "Disponible" }
          ]
        };
    }
  };

  const content = getHeroContent();

  return (
    <section className="relative min-h-[90vh] flex items-center overflow-hidden">
      {/* Background Image with Overlay */}
      <div className="absolute inset-0 z-0">
        <img
          src={heroImage}
          alt="Bike Concierge"
          className="w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-br from-black/80 via-black/60 to-black/40" />
      </div>

      {/* Animated Background Shapes */}
      <div className="absolute inset-0 z-0 overflow-hidden">
        <div className="absolute top-20 left-10 w-72 h-72 bg-bike-green/20 rounded-full blur-3xl animate-pulse" />
        <div className="absolute bottom-20 right-10 w-96 h-96 bg-bike-blue/20 rounded-full blur-3xl animate-pulse delay-700" />
      </div>

      {/* Content */}
      <div className="container mx-auto px-4 relative z-10">
        <div className="max-w-4xl mx-auto text-center">
          {/* Badge */}
          <Badge 
            variant="outline" 
            className="mb-6 bg-white/10 border-white/20 text-white backdrop-blur-md animate-fade-in"
          >
            <Shield className="h-3 w-3 mr-2" />
            {content.badge}
          </Badge>

          {/* Title */}
          <h1 className="text-5xl md:text-7xl font-bold text-white mb-6 leading-tight animate-fade-in">
            {content.title}
          </h1>

          {/* Subtitle */}
          <p className="text-xl md:text-2xl text-white/90 mb-8 max-w-2xl mx-auto animate-fade-in">
            {content.subtitle}
          </p>

          {/* CTA Buttons */}
          <div className="flex flex-col sm:flex-row gap-4 justify-center mb-12 animate-fade-in">
            <Button
              size="lg"
              className="text-lg px-8 py-6 bg-bike-green hover:bg-bike-green/90 text-white shadow-lg hover:shadow-xl transition-all hover:scale-105"
              onClick={scrollToMap}
            >
              {content.primaryCta}
              <ChevronRight className="ml-2 h-5 w-5" />
            </Button>
            <Button
              size="lg"
              variant="outline"
              className="text-lg px-8 py-6 bg-white/10 border-white/30 text-white hover:bg-white/20 backdrop-blur-md"
            >
              En savoir plus
            </Button>
          </div>

          {/* Stats */}
          <div className="grid grid-cols-3 gap-8 max-w-2xl mx-auto animate-fade-in">
            {content.stats.map((stat, index) => (
              <div key={index} className="text-center">
                <div className="text-3xl md:text-4xl font-bold text-white mb-2">
                  {stat.value}
                </div>
                <div className="text-sm md:text-base text-white/70">
                  {stat.label}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Scroll Indicator */}
      <div className="absolute bottom-8 left-1/2 -translate-x-1/2 animate-bounce z-10">
        <div className="w-6 h-10 border-2 border-white/30 rounded-full flex justify-center p-2">
          <div className="w-1 h-3 bg-white/50 rounded-full" />
        </div>
      </div>
    </section>
  );
}
