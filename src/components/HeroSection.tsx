import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import heroImage from "@/assets/hero-bike-concierge.jpg";
import { 
  ShieldCheckIcon, 
  MapPinIcon, 
  ClockIcon,
  CurrencyEuroIcon 
} from "@heroicons/react/24/outline";

interface HeroSectionProps {
  userType: 'user' | 'owner' | 'admin';
}

const HeroSection = ({ userType }: HeroSectionProps) => {
  const getHeroContent = () => {
    switch (userType) {
      case 'user':
        return {
          title: "Sécurisez votre vélo en ville",
          subtitle: "Trouvez des espaces sécurisés chez nos commerçants partenaires. Réservez, payez et partez l'esprit tranquille.",
          cta: "Trouver un espace",
          features: [
            { icon: ShieldCheckIcon, text: "Espaces sécurisés" },
            { icon: MapPinIcon, text: "Près de chez vous" },
            { icon: ClockIcon, text: "Réservation instantanée" }
          ]
        };
      case 'owner':
        return {
          title: "Monétisez votre espace commercial",
          subtitle: "Proposez un service de conciergerie vélo dans votre commerce et générez des revenus supplémentaires.",
          cta: "Devenir partenaire",
          features: [
            { icon: CurrencyEuroIcon, text: "Revenus supplémentaires" },
            { icon: ShieldCheckIcon, text: "Service clé en main" },
            { icon: MapPinIcon, text: "Clientèle de proximité" }
          ]
        };
      case 'admin':
        return {
          title: "Gérez votre réseau de conciergeries",
          subtitle: "Supervisez les espaces, analysez les performances et développez votre réseau de partenaires.",
          cta: "Accéder au dashboard",
          features: [
            { icon: MapPinIcon, text: "Vue d'ensemble du réseau" },
            { icon: CurrencyEuroIcon, text: "Suivi des revenus" },
            { icon: ShieldCheckIcon, text: "Contrôle qualité" }
          ]
        };
    }
  };

  const content = getHeroContent();

  return (
    <div className="relative overflow-hidden">
      {/* Hero Background */}
      <div className="absolute inset-0">
        <img 
          src={heroImage} 
          alt="Conciergerie vélo"
          className="w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-black/60 via-black/40 to-transparent"></div>
      </div>

      {/* Hero Content */}
      <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-24 lg:py-32">
        <div className="lg:grid lg:grid-cols-2 lg:gap-8 items-center">
          <div className="mb-8 lg:mb-0">
            <h1 className="text-4xl lg:text-6xl font-bold text-white mb-6 leading-tight">
              {content.title}
            </h1>
            <p className="text-xl text-white/90 mb-8 leading-relaxed">
              {content.subtitle}
            </p>
            
            <div className="flex flex-col sm:flex-row gap-4 mb-8">
              <Button 
                variant="hero" 
                size="lg"
                className="text-lg px-8 py-4"
              >
                {content.cta}
              </Button>
              <Button 
                variant="outline" 
                size="lg"
                className="text-lg px-8 py-4 bg-white/10 border-white/30 text-white hover:bg-white/20 backdrop-blur-sm"
              >
                En savoir plus
              </Button>
            </div>

            {/* Features */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              {content.features.map((feature, index) => (
                <div key={index} className="flex items-center space-x-3 text-white/90">
                  <feature.icon className="w-5 h-5 text-bike-green-light" />
                  <span className="text-sm font-medium">{feature.text}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="lg:ml-8">
            <Card className="bg-white/95 backdrop-blur-sm p-6 shadow-xl">
              <div className="text-center">
                <h3 className="text-2xl font-bold text-foreground mb-4">
                  Rejoignez le réseau
                </h3>
                <div className="grid grid-cols-3 gap-4 mb-6">
                  <div className="text-center">
                    <div className="text-2xl font-bold text-bike-green">150+</div>
                    <div className="text-sm text-muted-foreground">Espaces</div>
                  </div>
                  <div className="text-center">
                    <div className="text-2xl font-bold text-bike-blue">5000+</div>
                    <div className="text-sm text-muted-foreground">Cyclistes</div>
                  </div>
                  <div className="text-center">
                    <div className="text-2xl font-bold text-bike-orange">24/7</div>
                    <div className="text-sm text-muted-foreground">Support</div>
                  </div>
                </div>
                <Button variant="accent" className="w-full">
                  Commencer maintenant
                </Button>
              </div>
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
};

export default HeroSection;