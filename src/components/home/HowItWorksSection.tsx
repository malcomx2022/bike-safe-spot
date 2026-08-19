import { Card, CardContent } from "@/components/ui/card";
import { Search, Calendar, QrCode, CheckCircle } from "lucide-react";

// Les 4 étapes reflètent le cycle de vie réel d'une réservation :
// pending -> (paiement) confirmed -> (check-in) in_progress -> completed.
const steps = [
  {
    icon: Search,
    title: "Recherchez",
    description: "Trouvez une conciergerie près de votre destination sur la carte.",
  },
  {
    icon: Calendar,
    title: "Réservez et payez",
    description: "Choisissez votre créneau, le montant est calculé puis réglé en ligne.",
  },
  {
    icon: QrCode,
    title: "Déposez",
    description: "Présentez le QR code de votre réservation pour le dépôt du vélo.",
  },
  {
    icon: CheckCircle,
    title: "Récupérez",
    description: "Reprenez votre vélo au retrait, puis laissez votre avis.",
  },
];

export default function HowItWorksSection() {
  return (
    <section
      id="how-it-works"
      className="py-20 bg-gradient-to-b from-secondary/20 to-background scroll-mt-16"
    >
      <div className="container mx-auto px-4">
        <div className="text-center mb-16">
          <h2 className="text-3xl md:text-4xl font-bold mb-4">Comment ça marche ?</h2>
          <p className="text-lg text-muted-foreground max-w-2xl mx-auto">
            Quatre étapes, de la recherche à la récupération de votre vélo.
          </p>
        </div>

        <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-8">
          {steps.map((step, index) => (
            <Card
              key={step.title}
              className="relative text-center hover:shadow-xl transition-all duration-300 border-2 hover:border-bike-green/20"
            >
              <CardContent className="p-6">
                <div className="absolute -top-4 left-1/2 -translate-x-1/2 w-12 h-12 bg-bike-green text-white rounded-full flex items-center justify-center font-bold text-xl shadow-lg">
                  {index + 1}
                </div>

                <div className="mt-8 mb-4 inline-flex p-4 bg-bike-blue/10 rounded-full">
                  <step.icon className="h-8 w-8 text-bike-blue" />
                </div>

                <h3 className="text-xl font-semibold mb-3">{step.title}</h3>
                <p className="text-muted-foreground">{step.description}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    </section>
  );
}
