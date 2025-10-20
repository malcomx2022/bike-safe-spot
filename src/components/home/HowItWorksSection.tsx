import { Card, CardContent } from "@/components/ui/card";
import { Search, Calendar, Lock, CheckCircle } from "lucide-react";

interface HowItWorksSectionProps {
  userType: 'user' | 'owner' | 'admin';
}

export default function HowItWorksSection({ userType }: HowItWorksSectionProps) {
  const getSteps = () => {
    switch (userType) {
      case 'owner':
        return [
          {
            icon: CheckCircle,
            title: "Inscription gratuite",
            description: "Créez votre compte et renseignez vos informations"
          },
          {
            icon: Lock,
            title: "Configuration",
            description: "Définissez vos tarifs, horaires et capacité"
          },
          {
            icon: Calendar,
            title: "Validation",
            description: "Notre équipe valide votre espace en 24h"
          },
          {
            icon: CheckCircle,
            title: "Génération de revenus",
            description: "Commencez à recevoir des réservations"
          }
        ];
      case 'admin':
        return [
          {
            icon: Search,
            title: "Supervision",
            description: "Surveillez l'activité de toutes les conciergeries"
          },
          {
            icon: Calendar,
            title: "Gestion",
            description: "Validez les nouveaux partenaires et gérez les litiges"
          },
          {
            icon: Lock,
            title: "Sécurité",
            description: "Assurez la conformité et la qualité du service"
          },
          {
            icon: CheckCircle,
            title: "Optimisation",
            description: "Analysez et améliorez les performances du réseau"
          }
        ];
      default: // cyclist
        return [
          {
            icon: Search,
            title: "Recherchez",
            description: "Trouvez une conciergerie près de votre destination"
          },
          {
            icon: Calendar,
            title: "Réservez",
            description: "Choisissez vos dates et confirmez votre réservation"
          },
          {
            icon: Lock,
            title: "Déposez",
            description: "Scannez le QR code et déposez votre vélo en toute sécurité"
          },
          {
            icon: CheckCircle,
            title: "Profitez",
            description: "Vaquez à vos occupations l'esprit tranquille"
          }
        ];
    }
  };

  const steps = getSteps();

  return (
    <section className="py-20 bg-gradient-to-b from-secondary/20 to-background">
      <div className="container mx-auto px-4">
        <div className="text-center mb-16">
          <h2 className="text-4xl font-bold mb-4">
            Comment ça marche ?
          </h2>
          <p className="text-xl text-muted-foreground max-w-2xl mx-auto">
            Seulement 4 étapes pour profiter de notre service
          </p>
        </div>

        <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-8 relative">
          {/* Connection Lines (hidden on mobile) */}
          <div className="hidden lg:block absolute top-20 left-0 right-0 h-0.5 bg-gradient-to-r from-bike-green via-bike-blue to-bike-green" 
               style={{ width: 'calc(100% - 8rem)', left: '4rem' }} />

          {steps.map((step, index) => (
            <div key={index} className="relative">
              <Card className="text-center hover:shadow-xl transition-all duration-300 border-2 hover:border-bike-green/20">
                <CardContent className="p-6">
                  {/* Step Number */}
                  <div className="absolute -top-4 left-1/2 -translate-x-1/2 w-12 h-12 bg-bike-green text-white rounded-full flex items-center justify-center font-bold text-xl shadow-lg">
                    {index + 1}
                  </div>

                  {/* Icon */}
                  <div className="mt-8 mb-4 inline-flex p-4 bg-bike-blue/10 rounded-full">
                    <step.icon className="h-8 w-8 text-bike-blue" />
                  </div>

                  {/* Content */}
                  <h3 className="text-xl font-semibold mb-3">{step.title}</h3>
                  <p className="text-muted-foreground">{step.description}</p>
                </CardContent>
              </Card>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
