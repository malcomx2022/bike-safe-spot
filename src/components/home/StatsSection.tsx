import { Card, CardContent } from "@/components/ui/card";
import { TrendingUp, Users, MapPin, Star } from "lucide-react";

export default function StatsSection() {
  const stats = [
    {
      icon: MapPin,
      value: "150+",
      label: "Conciergeries",
      color: "text-bike-green"
    },
    {
      icon: Users,
      value: "5000+",
      label: "Cyclistes actifs",
      color: "text-bike-blue"
    },
    {
      icon: TrendingUp,
      value: "98%",
      label: "Taux de satisfaction",
      color: "text-bike-green"
    },
    {
      icon: Star,
      value: "4.9/5",
      label: "Note moyenne",
      color: "text-bike-orange"
    }
  ];

  return (
    <section className="py-20 bg-gradient-to-br from-bike-green/5 via-background to-bike-blue/5">
      <div className="container mx-auto px-4">
        <div className="text-center mb-16">
          <h2 className="text-4xl font-bold mb-4">
            Ils nous font confiance
          </h2>
          <p className="text-xl text-muted-foreground max-w-2xl mx-auto">
            Rejoignez des milliers de cyclistes qui utilisent déjà notre service
          </p>
        </div>

        <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-6">
          {stats.map((stat, index) => (
            <Card 
              key={index}
              className="group hover:shadow-xl transition-all duration-300 hover:-translate-y-2 border-2 hover:border-bike-green/20 bg-gradient-to-br from-white to-secondary/30"
            >
              <CardContent className="p-8 text-center">
                <div className={`inline-flex p-4 bg-secondary rounded-full mb-4 group-hover:scale-110 transition-transform ${stat.color}`}>
                  <stat.icon className="h-8 w-8" />
                </div>
                <div className="text-4xl font-bold mb-2">{stat.value}</div>
                <div className="text-muted-foreground font-medium">{stat.label}</div>
              </CardContent>
            </Card>
          ))}
        </div>

        {/* Testimonials */}
        <div className="mt-16 grid md:grid-cols-3 gap-6">
          {[
            {
              name: "Marie L.",
              role: "Cycliste quotidienne",
              comment: "Plus de stress pour trouver où garer mon vélo ! Service impeccable.",
              rating: 5
            },
            {
              name: "Pierre D.",
              role: "Propriétaire de café",
              comment: "Un revenu supplémentaire sans effort. Je recommande vivement !",
              rating: 5
            },
            {
              name: "Sophie M.",
              role: "Étudiante",
              comment: "Pratique et sécurisé. Exactement ce dont j'avais besoin.",
              rating: 5
            }
          ].map((testimonial, index) => (
            <Card key={index} className="hover:shadow-lg transition-shadow">
              <CardContent className="p-6">
                <div className="flex mb-3">
                  {[...Array(testimonial.rating)].map((_, i) => (
                    <Star key={i} className="h-4 w-4 fill-bike-orange text-bike-orange" />
                  ))}
                </div>
                <p className="text-muted-foreground mb-4 italic">"{testimonial.comment}"</p>
                <div>
                  <div className="font-semibold">{testimonial.name}</div>
                  <div className="text-sm text-muted-foreground">{testimonial.role}</div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    </section>
  );
}
