import { Card, CardContent } from "@/components/ui/card";
import { Shield, MapPin, CreditCard, Star } from "lucide-react";

// Chaque promesse ci-dessous correspond à une fonctionnalité effectivement
// livrée par le produit. Ne pas y ajouter d'engagement (assurance, SLA, volume)
// qui ne serait pas tenu par la plateforme.
const features = [
  {
    icon: MapPin,
    title: "Emplacements géolocalisés",
    description:
      "Cherchez par adresse, filtrez par prix, capacité ou équipements et triez par distance.",
  },
  {
    icon: Shield,
    title: "Conciergeries vérifiées",
    description:
      "Chaque conciergerie est validée par notre équipe avant d'apparaître sur la carte.",
  },
  {
    icon: CreditCard,
    title: "Tarifs transparents",
    description:
      "Prix à l'heure ou à la journée affichés avant réservation, calculés côté serveur.",
  },
  {
    icon: Star,
    title: "Avis de la communauté",
    description:
      "Consultez les notes laissées par les cyclistes après leur séjour.",
  },
];

export default function FeaturesSection() {
  return (
    <section className="py-20 bg-background">
      <div className="container mx-auto px-4">
        <div className="text-center mb-16">
          <h2 className="text-3xl md:text-4xl font-bold mb-4">
            Pourquoi BikeConciergerie ?
          </h2>
          <p className="text-lg text-muted-foreground max-w-2xl mx-auto">
            Une solution simple pour trouver, réserver et payer un stationnement vélo.
          </p>
        </div>

        <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-6">
          {features.map((feature) => (
            <Card
              key={feature.title}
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
