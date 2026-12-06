import { formatMoney } from "@/lib/money";
import { useMemo } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { MapPin, Building2, Euro } from "lucide-react";
import { useConcierges } from "@/hooks/useConcierges";

// Aucun chiffre n'est écrit en dur ici : tout est dérivé de la liste publique
// des conciergeries. Si le réseau est vide, la section n'est pas affichée.
export default function NetworkSection() {
  const { concierges, loading } = useConcierges();

  const stats = useMemo(() => {
    if (concierges.length === 0) return null;

    const cities = new Set(
      concierges.map((c) => c.city?.trim().toLowerCase()).filter(Boolean),
    );
    const rates = concierges
      .map((c) => c.hourly_rate)
      .filter((r): r is number => typeof r === "number" && Number.isFinite(r));
    const minRate = rates.length > 0 ? Math.min(...rates) : null;

    return [
      {
        icon: Building2,
        value: String(concierges.length),
        label: concierges.length > 1 ? "Conciergeries partenaires" : "Conciergerie partenaire",
        color: "text-bike-green",
      },
      {
        icon: MapPin,
        value: String(cities.size),
        label: cities.size > 1 ? "Villes couvertes" : "Ville couverte",
        color: "text-bike-blue",
      },
      ...(minRate !== null
        ? [
            {
              icon: Euro,
              value: `${formatMoney(minRate)}/h`,
              label: "À partir de",
              color: "text-bike-green",
            },
          ]
        : []),
    ];
  }, [concierges]);

  if (loading || !stats) return null;

  return (
    <section className="py-16 bg-gradient-to-br from-bike-green/5 via-background to-bike-blue/5">
      <div className="container mx-auto px-4">
        <div className="text-center mb-10">
          <h2 className="text-3xl md:text-4xl font-bold mb-4">Le réseau aujourd'hui</h2>
          <p className="text-lg text-muted-foreground max-w-2xl mx-auto">
            Les conciergeries actuellement disponibles à la réservation.
          </p>
        </div>

        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3 max-w-4xl mx-auto">
          {stats.map((stat) => (
            <Card key={stat.label} className="border-2">
              <CardContent className="p-8 text-center">
                <div className={`inline-flex p-4 bg-secondary rounded-full mb-4 ${stat.color}`}>
                  <stat.icon className="h-8 w-8" />
                </div>
                <div className="text-4xl font-bold mb-2">{stat.value}</div>
                <div className="text-muted-foreground font-medium">{stat.label}</div>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    </section>
  );
}
