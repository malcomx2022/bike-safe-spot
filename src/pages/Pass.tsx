import { Link, Navigate, useNavigate } from "react-router-dom";
import { CalendarCheck, CalendarRange, Clock, QrCode } from "lucide-react";
import Navigation from "@/components/Navigation";
import Footer from "@/components/Footer";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { useConfig } from "@/hooks/useConfig";
import { useConcierges } from "@/hooks/useConcierges";
import { formatMoney } from "@/lib/money";

/** Plus bas tarif publié par les sites ; `null` si aucun ne le propose. */
const lowest = (values: (number | null | undefined)[]) => {
  const published = values.map(Number).filter((n) => n > 0);
  return published.length ? Math.min(...published) : null;
};

// Réponses fidèles au fonctionnement actuel : pass mensuel et annuel en abonnement
// (renouvelés jusqu'à résiliation), pass journée ponctuel, prix fixé par le site.
const faq = [
  {
    q: "Comment fonctionne le pass ?",
    a: "Vous choisissez un site et payez en ligne : une place vous y est réservée tout de suite, pour un mois ou un an (24 h, à la date de votre choix, pour le pass journée). Vous présentez votre QR code pour déposer votre vélo.",
  },
  {
    q: "Le pass se renouvelle-t-il automatiquement ?",
    a: "Oui pour le pass mensuel et le pass annuel : ils sont reconduits et prélevés à chaque échéance, jusqu'à ce que vous les résiliiez. Le pass journée, lui, ne se renouvelle pas.",
  },
  {
    q: "Puis-je résilier ?",
    a: "Oui, à tout moment et sans frais depuis « Mon pass » : vous gardez votre place jusqu'à la fin de la période déjà payée, puis plus rien n'est prélevé. Le pass journée suit la politique d'annulation du site, affichée avant la réservation.",
  },
  {
    q: "Qui fixe le prix ?",
    a: "Chaque site fixe ses tarifs. Le montant est calculé et affiché avant le paiement.",
  },
];

export default function Pass() {
  const navigate = useNavigate();
  const config = useConfig();
  const { concierges, loading, error } = useConcierges();

  if (config?.passes_enabled === false) return <Navigate to="/" replace />;

  const priceLabel = (amount: number | null) =>
    loading
      ? "Chargement des tarifs…"
      : error
        ? "Tarif indisponible"
        : amount === null
          ? "Aucun site ne le propose encore"
          : `dès ${formatMoney(amount)}`;

  const lowestMonthly = lowest(concierges.map((c) => c.monthly_rate));

  const plans = [
    {
      icon: CalendarCheck,
      title: "Pass mensuel",
      description: "Une place réservée, renouvelée chaque mois, sans engagement.",
      price: priceLabel(lowestMonthly),
      highlight: true,
    },
    {
      icon: CalendarRange,
      title: "Pass annuel",
      description: "Un an de stationnement, 2 mois offerts.",
      // Même règle que le serveur : 10 mensualités du site (D1).
      price: priceLabel(lowestMonthly === null ? null : lowestMonthly * 10),
      highlight: false,
    },
    {
      icon: QrCode,
      title: "Pass journée",
      description: "24 h, pour un déplacement ou une visite.",
      price: priceLabel(lowest(concierges.map((c) => c.daily_rate))),
      highlight: false,
    },
    ...(config?.hourly_enabled === false
      ? []
      : [
          {
            icon: Clock,
            title: "Accès ponctuel",
            description: "Quelques heures, aux dates de votre choix.",
            price: priceLabel(lowest(concierges.map((c) => c.hourly_rate))),
            highlight: false,
          },
        ]),
  ];

  const chooseSite = () => navigate("/#map-section");

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <Navigation userType="user" />
      <main className="flex-1 container mx-auto px-4 py-10 space-y-12">
        <section className="max-w-2xl mx-auto text-center space-y-4">
          <h1 className="text-3xl md:text-4xl font-bold">Prenez un pass vélo</h1>
          <p className="text-muted-foreground">
            Une place sécurisée chez une conciergerie partenaire, payée en ligne et accessible avec votre QR code.
          </p>
        </section>

        <section aria-label="Formules" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {plans.map(({ icon: Icon, title, description, price, highlight }) => (
            <Card key={title} className={highlight ? "border-primary" : undefined}>
              <CardHeader>
                <Icon className="h-6 w-6 text-bike-green" aria-hidden="true" />
                <CardTitle>{title}</CardTitle>
                <CardDescription>{description}</CardDescription>
              </CardHeader>
              <CardContent>
                <p className="text-xl font-semibold">{price}</p>
                <p className="text-xs text-muted-foreground">Prix fixé par chaque site</p>
              </CardContent>
              <CardFooter>
                <Button className="w-full" variant={highlight ? "default" : "outline"} onClick={chooseSite}>
                  Choisir un site
                </Button>
              </CardFooter>
            </Card>
          ))}
        </section>

        <section className="max-w-2xl mx-auto w-full">
          <h2 className="text-2xl font-semibold mb-4">Questions fréquentes</h2>
          <Accordion type="single" collapsible>
            {faq.map(({ q, a }) => (
              <AccordionItem key={q} value={q}>
                <AccordionTrigger>{q}</AccordionTrigger>
                <AccordionContent>{a}</AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
          <p className="mt-6 text-sm text-muted-foreground">
            Vous êtes employeur ?{" "}
            <Link to="/employeurs" className="underline">
              Offrez le pass à vos salariés
            </Link>
            .
          </p>
        </section>
      </main>
      <Footer />
    </div>
  );
}
