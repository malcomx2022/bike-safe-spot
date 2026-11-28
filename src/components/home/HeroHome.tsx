import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Shield, ChevronRight, QrCode, CreditCard, CalendarCheck } from "lucide-react";
import { useConfig } from "@/hooks/useConfig";
import heroImage from "@/assets/hero-bike-concierge.jpg";

// Repères factuels, adossés à des fonctionnalités réellement implémentées
// (paiement Stripe, QR code de dépôt, fenêtre d'annulation par conciergerie).
const highlights = [
  { icon: CalendarCheck, label: "Réservation en ligne" },
  { icon: CreditCard, label: "Paiement sécurisé" },
  { icon: QrCode, label: "Dépôt par QR code" },
];

const scrollTo = (id: string) =>
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });

const primaryClass =
  "text-lg px-8 py-6 bg-bike-green hover:bg-bike-green/90 text-white shadow-lg transition-all hover:scale-105";
const secondaryClass =
  "text-lg px-8 py-6 bg-white/10 border-white/30 text-white hover:bg-white/20 hover:text-white backdrop-blur-md";

export default function HeroHome() {
  const navigate = useNavigate();
  // Le pass est le produit principal ; l'accès ponctuel passe au second plan.
  const passesEnabled = useConfig()?.passes_enabled !== false;

  return (
    <section className="relative min-h-[80vh] flex items-center overflow-hidden">
      {/* Image de fond + voile de lisibilité */}
      <div className="absolute inset-0 z-0">
        <img
          src={heroImage}
          alt=""
          aria-hidden="true"
          className="w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-br from-black/80 via-black/65 to-black/50" />
      </div>

      <div className="container mx-auto px-4 relative z-10 py-20">
        <div className="max-w-3xl mx-auto text-center">
          <Badge
            variant="outline"
            className="mb-6 bg-white/10 border-white/20 text-white backdrop-blur-md"
          >
            <Shield className="h-3 w-3 mr-2" />
            Stationnement vélo sécurisé
          </Badge>

          <h1 className="text-4xl md:text-6xl font-bold text-white mb-6 leading-tight">
            Stationnez votre vélo en toute sérénité
          </h1>

          <p className="text-lg md:text-xl text-white/90 mb-8 max-w-2xl mx-auto">
            {passesEnabled
              ? "Prenez un pass chez une conciergerie partenaire : une place vous attend pendant 30 jours, payée en ligne, accessible avec votre QR code."
              : "Réservez un emplacement chez une conciergerie partenaire, payez en ligne et déposez votre vélo en présentant votre QR code."}
          </p>

          <div className="flex flex-col sm:flex-row gap-4 justify-center mb-12">
            {passesEnabled ? (
              <>
                <Button size="lg" className={primaryClass} onClick={() => navigate("/pass")}>
                  Prendre un pass
                  <ChevronRight className="ml-2 h-5 w-5" />
                </Button>
                <Button size="lg" variant="outline" className={secondaryClass} onClick={() => scrollTo("map-section")}>
                  Accès ponctuel
                </Button>
              </>
            ) : (
              <>
                <Button size="lg" className={primaryClass} onClick={() => scrollTo("map-section")}>
                  Trouver une conciergerie
                  <ChevronRight className="ml-2 h-5 w-5" />
                </Button>
                <Button size="lg" variant="outline" className={secondaryClass} onClick={() => scrollTo("how-it-works")}>
                  Comment ça marche
                </Button>
              </>
            )}
          </div>

          <ul className="flex flex-wrap justify-center gap-3">
            {highlights.map(({ icon: Icon, label }) => (
              <li
                key={label}
                className="flex items-center gap-2 rounded-full bg-white/10 border border-white/20 backdrop-blur-md px-4 py-2 text-white"
              >
                {/* Variante claire du vert, et pas le vert d'action : ces pastilles
                    sont posées sur le héro assombri, où le vert-conciergerie plafonne
                    à 2:1. C'est la seule ligne de cet écran que le lot socle touche —
                    le reste du héro appartient à son lot de migration. */}
                <Icon className="h-4 w-4 text-bike-green-light" />
                <span className="text-sm">{label}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
