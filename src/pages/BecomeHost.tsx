import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { CalendarCheck, QrCode, Wallet } from "lucide-react";
import Navigation from "@/components/Navigation";
import Footer from "@/components/Footer";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { ErrorState } from "@/components/shared/States";
import { useConfigQuery } from "@/hooks/useConfig";
import { api, ApiError } from "@/lib/api";
import type { HostBusinessType } from "@/lib/apiTypes";
import { formatMoney } from "@/lib/money";
import { attributionSource } from "@/lib/attribution";
import { INSURANCE_MINIMUMS_TEXT } from "@/lib/insurance";
import { HOST_BUSINESS_TYPE_LABELS } from "@/lib/hostLeads";
import {
  commissionLabel,
  DAYS_PER_MONTH,
  estimateHostRevenue,
  type CommissionTerms,
  type HostRevenueMode,
} from "@/lib/hostRevenue";

/**
 * Funnel d'acquisition des hôtes : page « Devenir hôte ». Attirer (bénéfices, preuves vraies dans
 * le produit), capter (simulateur indicatif, formulaire de rappel → `POST /host-leads`), convertir
 * (rendez-vous de 15 min, ou inscription directe sur le compte hôte). Aucun montant n'est figé :
 * le taux vient de `GET /commission-settings`, les prix proposés de `GET /config`.
 */

// Uniquement ce que la plateforme fait déjà (plan d'acquisition, D3) : aucune promesse de sécurité absolue.
const benefits = [
  {
    icon: CalendarCheck,
    title: "Réservations et paiements en ligne",
    text: "Les cyclistes réservent et paient avant de venir. Vous suivez tout dans votre agenda, exportable en iCal.",
  },
  {
    icon: QrCode,
    title: "Un accès contrôlé, même sans réseau",
    text: "Chaque cycliste présente un QR code ou un code PIN que vous vérifiez sur votre téléphone, même hors connexion.",
  },
  {
    icon: Wallet,
    title: "Des reversements automatiques",
    text: "Votre part est virée sur votre compte bancaire par Stripe, sans facture à émettre ni relance à faire.",
  },
];

const steps = [
  { title: "Créez votre compte hôte", text: "Décrivez votre espace, vos horaires, vos tarifs et le nombre de places." },
  {
    title: "Votre fiche est relue",
    text: "Nous vérifions votre statut (professionnel ou particulier) et votre attestation d'assurance avant publication.",
  },
  { title: "Les cyclistes réservent", text: "À l'heure, à la journée ou au mois, payé en ligne avant d'arriver." },
  { title: "Vous êtes reversé", text: "Une fois le stationnement rendu ; un pass mensuel dès son paiement." },
];

const BUSINESS_TYPES = Object.keys(HOST_BUSINESS_TYPE_LABELS) as HostBusinessType[];

const EMPTY_FORM = {
  business_name: "",
  business_type: "" as HostBusinessType | "",
  contact_name: "",
  email: "",
  phone: "",
  address: "",
  message: "",
  website: "",
};

const toCount = (value: string) => Math.max(0, Math.floor(Number(value) || 0));
const toPrice = (value: string) => Math.max(0, Number(value) || 0);

export default function BecomeHost() {
  const configQuery = useConfigQuery();
  const config = configQuery.data;
  const commissionQuery = useQuery({
    queryKey: ["commission-settings"],
    queryFn: () => api.getCommissionSettings(),
    staleTime: 5 * 60_000,
  });
  const settings = commissionQuery.data;
  const terms: CommissionTerms | null = settings
    ? { rate: Number(settings.commission_rate), fixedFee: Number(settings.fixed_fee) }
    : null;
  const scheduled = settings?.scheduled ?? null;

  const [spots, setSpots] = useState(10);
  const [occupancy, setOccupancy] = useState(50);
  const [mode, setMode] = useState<HostRevenueMode>("monthly");
  // Prix saisi par l'hôte ; vide = prix proposé par la plateforme, chargé avec les réglages.
  const [customPrice, setCustomPrice] = useState<Record<HostRevenueMode, string>>({ monthly: "", daily: "" });
  const suggested = config ? (mode === "monthly" ? config.suggested_monthly_rate : config.suggested_daily_rate) : null;
  const price = customPrice[mode] !== "" ? toPrice(customPrice[mode]) : suggested;

  const [form, setForm] = useState(EMPTY_FORM);
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const update = (patch: Partial<typeof EMPTY_FORM>) => setForm((f) => ({ ...f, ...patch }));

  const estimate = terms && price !== null ? estimateHostRevenue({ spots, occupancy, price, mode }, terms) : null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.business_type) {
      setError("Indiquez le type d'établissement.");
      return;
    }
    if (spots < 1) {
      setError("Indiquez au moins une place dans le simulateur.");
      return;
    }
    setSending(true);
    setError(null);
    try {
      await api.createHostLead({ ...form, business_type: form.business_type, spots, source: attributionSource() });
      setSentTo(form.email);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Envoi impossible pour le moment. Réessayez.");
    } finally {
      setSending(false);
    }
  };

  const faq: { q: string; a: React.ReactNode }[] = [
    {
      q: "Combien cela me coûte-t-il ?",
      a: terms ? (
        <>
          Aucun abonnement ni frais d'inscription. BikeConciergerie retient une commission de{" "}
          {commissionLabel(terms)} reçu d'un cycliste ; le reste vous est reversé.
          {scheduled && scheduled.effective_from && (
            <>
              {" "}
              Ce taux passera à {commissionLabel({ rate: Number(scheduled.commission_rate), fixedFee: Number(scheduled.fixed_fee) })}{" "}
              le {format(new Date(scheduled.effective_from), "d MMMM yyyy", { locale: fr })}.
            </>
          )}
        </>
      ) : (
        "Aucun abonnement ni frais d'inscription : une commission est retenue sur chaque paiement reçu d'un cycliste."
      ),
    },
    {
      q: "Qui est responsable des vélos ?",
      a: (
        <>
          Vous gardez les vélos qui vous sont confiés : c'est pourquoi une assurance est demandée avant la
          publication de votre fiche. {INSURANCE_MINIMUMS_TEXT} Beaucoup de contrats professionnels la prévoient
          déjà : demandez une attestation à votre assureur.
        </>
      ),
    },
    {
      q: "Quand suis-je payé ?",
      a: "Une réservation vous est reversée une fois le stationnement rendu ; un pass mensuel, dès son paiement. Les virements passent par Stripe sur le compte bancaire que vous renseignez.",
    },
    {
      q: "Puis-je fixer mes prix et mes horaires ?",
      a: "Oui. Vous choisissez vos tarifs à l'heure, à la journée et au mois, vos horaires et votre politique d'annulation. Vous pouvez aussi bloquer des créneaux.",
    },
    {
      q: "Et si un cycliste ne vient pas ?",
      a: "Après un délai de grâce et deux tentatives de contact, vous pouvez constater son absence : des frais de non-présentation vous restent acquis, selon le barème des conditions générales.",
    },
    {
      q: "Je suis un particulier, est-ce possible ?",
      a: "Oui. Votre statut (particulier ou professionnel) est affiché sur votre fiche, comme la loi l'exige, et vos revenus font l'objet de la déclaration annuelle des plateformes (DAC7) à l'administration fiscale.",
    },
    {
      q: "Les conditions peuvent-elles changer ?",
      a: "Toute hausse de commission vous est annoncée par email 15 jours avant d'entrer en vigueur. Une baisse s'applique tout de suite.",
    },
  ];

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <Navigation userType="user" />
      <main id="contenu" className="flex-1 container mx-auto px-4 py-10 space-y-12">
        <section className="max-w-2xl mx-auto text-center space-y-4">
          <p className="text-sm font-medium text-bike-green">Devenir hôte à Lyon</p>
          <h1 className="text-3xl md:text-4xl font-bold">Vos mètres carrés inoccupés deviennent un revenu</h1>
          <p className="text-muted-foreground">
            Une cour, un local, quelques places de parking : accueillez des vélos en toute simplicité.
            Réservations, paiement, accès et reversements sont automatiques, et des cyclistes passent devant chez vous.
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <Button asChild>
              <a href="#simulateur">Simuler mes revenus</a>
            </Button>
            <Button asChild variant="outline">
              <a href="#contact">Parler à l'équipe</a>
            </Button>
          </div>
        </section>

        <section aria-label="Avantages" className="grid gap-4 sm:grid-cols-3">
          {benefits.map(({ icon: Icon, title, text }) => (
            <Card key={title}>
              <CardHeader>
                <Icon className="h-6 w-6 text-bike-green" aria-hidden="true" />
                <CardTitle className="text-lg">{title}</CardTitle>
                <CardDescription>{text}</CardDescription>
              </CardHeader>
            </Card>
          ))}
        </section>

        <section aria-labelledby="etapes" className="max-w-4xl mx-auto">
          <h2 id="etapes" className="text-2xl font-semibold mb-4 text-center">
            Comment ça marche
          </h2>
          <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {steps.map(({ title, text }, i) => (
              <li key={title} className="rounded-lg border p-4">
                <span className="text-sm font-semibold text-bike-green">Étape {i + 1}</span>
                <p className="font-medium">{title}</p>
                <p className="text-sm text-muted-foreground">{text}</p>
              </li>
            ))}
          </ol>
        </section>

        <div className="grid gap-6 lg:grid-cols-2">
          <Card id="simulateur" className="scroll-mt-20">
            <CardHeader>
              <CardTitle>Simuler mes revenus</CardTitle>
              <CardDescription>
                Estimation indicative : vos revenus dépendent de vos tarifs et de la demande réelle.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap gap-2" role="group" aria-label="Formule louée">
                <Button
                  type="button"
                  variant={mode === "monthly" ? "default" : "outline"}
                  aria-pressed={mode === "monthly"}
                  onClick={() => setMode("monthly")}
                >
                  Pass mensuel
                </Button>
                <Button
                  type="button"
                  variant={mode === "daily" ? "default" : "outline"}
                  aria-pressed={mode === "daily"}
                  onClick={() => setMode("daily")}
                >
                  À la journée
                </Button>
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="space-y-2">
                  <Label htmlFor="spots">Places vélo</Label>
                  <Input
                    id="spots"
                    type="number"
                    min={1}
                    max={1000}
                    value={spots}
                    onChange={(e) => setSpots(Math.min(1000, toCount(e.target.value)))}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="occupancy">Occupation (%)</Label>
                  <Input
                    id="occupancy"
                    type="number"
                    min={0}
                    max={100}
                    step={5}
                    value={occupancy}
                    onChange={(e) => setOccupancy(Math.min(100, toCount(e.target.value)))}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="price">{mode === "monthly" ? "Prix du pass (€/mois)" : "Prix de la journée (€)"}</Label>
                  <Input
                    id="price"
                    type="number"
                    min={0}
                    step={0.1}
                    value={customPrice[mode] !== "" ? customPrice[mode] : (suggested ?? "")}
                    onChange={(e) => setCustomPrice((p) => ({ ...p, [mode]: e.target.value }))}
                  />
                </div>
              </div>

              {estimate && terms && price !== null ? (
                <dl className="space-y-3" aria-live="polite">
                  <div className="flex justify-between gap-4">
                    <dt>
                      Ventes payées par les cyclistes
                      <span className="block text-xs text-muted-foreground">
                        {mode === "monthly"
                          ? `${estimate.sales} pass à ${formatMoney(price)} par mois`
                          : `${estimate.sales} journées à ${formatMoney(price)} sur ${DAYS_PER_MONTH} jours`}
                      </span>
                    </dt>
                    <dd className="font-semibold">{formatMoney(estimate.gross)} / mois</dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt>
                      Commission BikeConciergerie
                      <span className="block text-xs text-muted-foreground">
                        {commissionLabel(terms)}, soit {formatMoney(estimate.commissionPerSale)} par vente
                      </span>
                    </dt>
                    <dd className="font-semibold">− {formatMoney(estimate.commission)} / mois</dd>
                  </div>
                  <div className="flex justify-between gap-4 border-t pt-3">
                    <dt className="font-semibold">
                      Vos revenus estimés
                      <span className="block text-xs font-normal text-muted-foreground">
                        Soit {formatMoney(estimate.net * 12)} par an, avant impôts
                      </span>
                    </dt>
                    <dd className="text-xl font-bold text-bike-green">{formatMoney(estimate.net)} / mois</dd>
                  </div>
                </dl>
              ) : commissionQuery.isError || configQuery.isError ? (
                <ErrorState
                  title="Simulation indisponible"
                  message="Les tarifs n'ont pas pu être chargés."
                  onRetry={() => {
                    if (commissionQuery.isError) void commissionQuery.refetch();
                    if (configQuery.isError) void configQuery.refetch();
                  }}
                  className="py-6"
                />
              ) : (
                <p className="text-sm text-muted-foreground">La simulation s'affiche dès que les tarifs sont chargés.</p>
              )}
            </CardContent>
          </Card>

          <Card id="contact" className="scroll-mt-20">
            <CardHeader>
              <CardTitle>Parler à l'équipe</CardTitle>
              <CardDescription>
                Laissez vos coordonnées : nous vous rappelons pour un échange de 15 minutes, sans engagement.
                Vous préférez commencer seul ?{" "}
                <Link to="/auth?tab=signup&role=owner" className="underline">
                  Créer mon compte hôte
                </Link>
                .
              </CardDescription>
            </CardHeader>
            <CardContent>
              {sentTo ? (
                <p role="status" className="text-bike-green">
                  Merci, votre demande est enregistrée. Une confirmation vient d'être envoyée à {sentTo}.
                </p>
              ) : (
                <form onSubmit={submit} className="relative space-y-4">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="business_name">Établissement *</Label>
                      <Input
                        id="business_name"
                        required
                        minLength={2}
                        autoComplete="organization"
                        value={form.business_name}
                        onChange={(e) => update({ business_name: e.target.value })}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="business_type">Type d'établissement *</Label>
                      <Select
                        value={form.business_type}
                        onValueChange={(v) => update({ business_type: v as HostBusinessType })}
                      >
                        <SelectTrigger id="business_type">
                          <SelectValue placeholder="Choisir" />
                        </SelectTrigger>
                        <SelectContent>
                          {BUSINESS_TYPES.map((t) => (
                            <SelectItem key={t} value={t}>
                              {HOST_BUSINESS_TYPE_LABELS[t]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="contact_name">Votre nom *</Label>
                      <Input
                        id="contact_name"
                        required
                        minLength={2}
                        autoComplete="name"
                        value={form.contact_name}
                        onChange={(e) => update({ contact_name: e.target.value })}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="email">Email *</Label>
                      <Input
                        id="email"
                        type="email"
                        required
                        autoComplete="email"
                        value={form.email}
                        onChange={(e) => update({ email: e.target.value })}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="phone">Téléphone (optionnel)</Label>
                      <Input
                        id="phone"
                        type="tel"
                        autoComplete="tel"
                        value={form.phone}
                        onChange={(e) => update({ phone: e.target.value })}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="address">Adresse ou quartier (optionnel)</Label>
                      <Input
                        id="address"
                        placeholder="Ex. Croix-Rousse, Lyon 4e"
                        value={form.address}
                        onChange={(e) => update({ address: e.target.value })}
                      />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="message">Votre espace en quelques mots (optionnel)</Label>
                    <Textarea
                      id="message"
                      placeholder="Cour fermée, local au rez-de-chaussée, horaires d'ouverture…"
                      value={form.message}
                      onChange={(e) => update({ message: e.target.value })}
                    />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Le nombre de places du simulateur ({spots}) accompagne la demande.
                  </p>

                  {/* Pot de miel : invisible et hors du parcours clavier ; un robot qui le remplit est ignoré. */}
                  <div aria-hidden="true" className="absolute left-[-10000px] top-auto h-px w-px overflow-hidden">
                    <label htmlFor="website">Site web</label>
                    <input
                      id="website"
                      type="text"
                      tabIndex={-1}
                      autoComplete="off"
                      value={form.website}
                      onChange={(e) => update({ website: e.target.value })}
                    />
                  </div>

                  <p className="text-xs text-muted-foreground">
                    Vos informations servent uniquement à traiter votre demande et à vous recontacter au sujet de
                    BikeConciergerie. Elles sont conservées au plus 3 ans sans échange ; vous pouvez demander leur
                    suppression ou vous opposer à nos messages à tout moment. Voir la{" "}
                    <Link to="/confidentialite" className="underline">
                      politique de confidentialité
                    </Link>
                    .
                  </p>

                  {error && (
                    <p role="alert" className="text-sm text-destructive">
                      {error}
                    </p>
                  )}

                  <Button type="submit" className="w-full" disabled={sending}>
                    {sending ? "Envoi en cours…" : "Être rappelé"}
                  </Button>
                </form>
              )}
            </CardContent>
          </Card>
        </div>

        <section className="max-w-3xl mx-auto w-full">
          <h2 className="text-2xl font-semibold mb-4">Questions fréquentes</h2>
          <Accordion type="single" collapsible>
            {faq.map(({ q, a }) => (
              <AccordionItem key={q} value={q}>
                <AccordionTrigger>{q}</AccordionTrigger>
                <AccordionContent>{a}</AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </section>
      </main>
      <Footer />
    </div>
  );
}
