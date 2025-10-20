import { Card, CardContent } from "@/components/ui/card";
import { Shield, Clock, MapPin, CreditCard, Bell, Star } from "lucide-react";

interface FeaturesSectionProps {
  userType: 'user' | 'owner' | 'admin';
}

export default function FeaturesSection({ userType }: FeaturesSectionProps) {
  const getFeatures = () => {
    switch (userType) {
      case 'owner':
        return [
          {
            icon: CreditCard,
            title: "Paiements automatiques",
            description: "Recevez vos revenus directement sur votre compte bancaire"
          },
          {
            icon: Bell,
            title: "Notifications en temps réel",
            description: "Restez informé de chaque réservation instantanément"
          },
          {
            icon: Shield,
            title: "Assurance incluse",
            description: "Protection complète pour vous et vos clients"
          },
          {
            icon: Star,
            title: "Support prioritaire",
            description: "Une équipe dédiée à votre réussite"
          }
        ];
      case 'admin':
        return [
          {
            icon: MapPin,
            title: "Vue d'ensemble complète",
            description: "Gérez toutes vos conciergeries depuis un seul endroit"
          },
          {
            icon: CreditCard,
            title: "Gestion financière",
            description: "Suivez les revenus et commissions en temps réel"
          },
          {
            icon: Bell,
            title: "Alertes intelligentes",
            description: "Soyez notifié des événements importants"
          },
          {
            icon: Star,
            title: "Analytics avancés",
            description: "Prenez des décisions basées sur les données"
          }
        ];
      default: // cyclist
        return [
          {
            icon: Shield,
            title: "Sécurité maximale",
            description: "Espaces surveillés avec caméras et accès sécurisé"
          },
          {
            icon: Clock,
            title: "Réservation instantanée",
            description: "Trouvez et réservez un emplacement en moins de 2 minutes"
          },
          {
            icon: MapPin,
            title: "Partout dans la ville",
            description: "Plus de 150 conciergeries près de chez vous"
          },
          {
            icon: CreditCard,
            title: "Paiement flexible",
            description: "À l'heure, à la journée ou au mois selon vos besoins"
          }
        ];
    }
  };

  const features = getFeatures();

  return (
    <section className="py-20 bg-background">
      <div className="container mx-auto px-4">
        <div className="text-center mb-16">
          <h2 className="text-4xl font-bold mb-4">
            Pourquoi choisir Bike Concierge ?
          </h2>
          <p className="text-xl text-muted-foreground max-w-2xl mx-auto">
            Une solution complète pour tous vos besoins de stationnement vélo
          </p>
        </div>

        <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-6">
          {features.map((feature, index) => (
            <Card 
              key={index}
              className="group hover:shadow-lg transition-all duration-300 hover:-translate-y-1 border-2 hover:border-bike-green/20"
            >
              <CardContent className="p-6">
                <div className="mb-4 inline-flex p-3 bg-bike-green/10 rounded-lg group-hover:bg-bike-green/20 transition-colors">
                  <feature.icon className="h-6 w-6 text-bike-green" />
                </div>
                <h3 className="text-xl font-semibold mb-2">{feature.title}</h3>
                <p className="text-muted-foreground">{feature.description}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    </section>
  );
}
