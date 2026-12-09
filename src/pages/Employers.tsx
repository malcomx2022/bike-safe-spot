import { useState } from "react";
import { Link } from "react-router-dom";
import { Building2, ShieldCheck, Wallet } from "lucide-react";
import Navigation from "@/components/Navigation";
import Footer from "@/components/Footer";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useConfigQuery } from "@/hooks/useConfig";
import { ErrorState } from "@/components/shared/States";
import { api, ApiError } from "@/lib/api";
import { formatMoney } from "@/lib/money";
import { attributionSource } from "@/lib/attribution";

const EMPTY_FORM = {
  company: "",
  siret: "",
  contact_name: "",
  email: "",
  phone: "",
  sites: "",
  message: "",
  website: "",
};

// Ce que la plateforme fait déjà ou construit avec l'employeur — pas de promesse
// sur le portail employeur, qui n'existe pas encore (lot B).
const benefits = [
  { icon: ShieldCheck, title: "Des places sécurisées", text: "Chez des conciergeries partenaires proches de vos sites." },
  { icon: Wallet, title: "Des pass pris en charge", text: "En tout ou partie par l'entreprise, selon votre politique mobilité." },
  { icon: Building2, title: "Une offre construite avec vous", text: "Sites, effectifs et budget : nous étudions vos besoins." },
];

const toCount = (value: string) => Math.max(0, Math.floor(Number(value) || 0));

export default function Employers() {
  const configQuery = useConfigQuery();
  const config = configQuery.data;
  const [employees, setEmployees] = useState(100);
  const [cyclists, setCyclists] = useState(10);
  const [subsidy, setSubsidy] = useState(50);
  const [form, setForm] = useState(EMPTY_FORM);
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const update = (patch: Partial<typeof EMPTY_FORM>) => setForm((f) => ({ ...f, ...patch }));

  // Tarifs issus des réglages plateforme : rien n'est figé dans la page.
  const estimate = config && {
    platform: Math.max(employees, config.employer_min_employees) * config.employer_per_employee_price,
    passes: (Math.min(cyclists, employees) * config.suggested_monthly_rate * subsidy) / 100,
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSending(true);
    setError(null);
    try {
      await api.createEmployerLead({ ...form, employees, source: attributionSource() });
      setSentTo(form.email);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Envoi impossible pour le moment. Réessayez.");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <Navigation userType="user" />
      <main id="contenu" className="flex-1 container mx-auto px-4 py-10 space-y-12">
        <section className="max-w-2xl mx-auto text-center space-y-4">
          <h1 className="text-3xl md:text-4xl font-bold">Offrez le vélo à vos salariés</h1>
          <p className="text-muted-foreground">
            Des places de stationnement sécurisées et des pass pris en charge par l'entreprise, pour faciliter
            les trajets à vélo de vos équipes.
          </p>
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

        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Estimer votre budget</CardTitle>
              <CardDescription>Estimation indicative, à confirmer par devis.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="space-y-2">
                  <Label htmlFor="employees">Salariés</Label>
                  <Input
                    id="employees"
                    type="number"
                    min={1}
                    value={employees}
                    onChange={(e) => setEmployees(toCount(e.target.value))}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="cyclists">Salariés cyclistes</Label>
                  <Input
                    id="cyclists"
                    type="number"
                    min={0}
                    value={cyclists}
                    onChange={(e) => setCyclists(toCount(e.target.value))}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="subsidy">Prise en charge (%)</Label>
                  <Input
                    id="subsidy"
                    type="number"
                    min={0}
                    max={100}
                    step={5}
                    value={subsidy}
                    onChange={(e) => setSubsidy(Math.min(100, toCount(e.target.value)))}
                  />
                </div>
              </div>

              {estimate ? (
                <dl className="space-y-3" aria-live="polite">
                  <div className="flex justify-between gap-4">
                    <dt>
                      Abonnement plateforme
                      <span className="block text-xs text-muted-foreground">
                        {formatMoney(config.employer_per_employee_price)} par salarié et par mois,{" "}
                        {config.employer_min_employees} salariés minimum
                      </span>
                    </dt>
                    <dd className="font-semibold">{formatMoney(estimate.platform)} / mois</dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt>
                      Prise en charge des pass
                      <span className="block text-xs text-muted-foreground">
                        Pass à {formatMoney(config.suggested_monthly_rate)} en moyenne, pris en charge à {subsidy} %
                      </span>
                    </dt>
                    <dd className="font-semibold">{formatMoney(estimate.passes)} / mois</dd>
                  </div>
                  <div className="flex justify-between gap-4 border-t pt-3">
                    <dt className="font-semibold">Total estimé</dt>
                    <dd className="text-xl font-bold text-bike-green">
                      {formatMoney(estimate.platform + estimate.passes)} / mois
                    </dd>
                  </div>
                </dl>
              ) : configQuery.isError ? (
                // Lot U : un échec laissait « s'affiche dès que les tarifs sont chargés » pour toujours.
                <ErrorState
                  title="Estimation indisponible"
                  message="Les tarifs n'ont pas pu être chargés."
                  onRetry={() => void configQuery.refetch()}
                  className="py-6"
                />
              ) : (
                <p className="text-sm text-muted-foreground">L'estimation s'affiche dès que les tarifs sont chargés.</p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Être recontacté</CardTitle>
              <CardDescription>
                Votre effectif ({employees} salariés) accompagne la demande.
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
                      <Label htmlFor="company">Entreprise *</Label>
                      <Input
                        id="company"
                        required
                        minLength={2}
                        autoComplete="organization"
                        value={form.company}
                        onChange={(e) => update({ company: e.target.value })}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="siret">SIRET (optionnel)</Label>
                      <Input
                        id="siret"
                        inputMode="numeric"
                        value={form.siret}
                        onChange={(e) => update({ siret: e.target.value })}
                      />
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
                      <Label htmlFor="email">Email professionnel *</Label>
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
                      <Label htmlFor="sites">Sites concernés (optionnel)</Label>
                      <Input
                        id="sites"
                        placeholder="Ex. Lyon Part-Dieu, Villeurbanne"
                        value={form.sites}
                        onChange={(e) => update({ sites: e.target.value })}
                      />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="message">Message (optionnel)</Label>
                    <Textarea
                      id="message"
                      value={form.message}
                      onChange={(e) => update({ message: e.target.value })}
                    />
                  </div>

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
                    Vos informations servent uniquement à traiter votre demande et à vous recontacter. Elles sont
                    conservées au plus 3 ans sans échange ; vous pouvez demander leur suppression à tout moment.
                    Voir la{" "}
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
                    {sending ? "Envoi en cours…" : "Être recontacté"}
                  </Button>
                </form>
              )}
            </CardContent>
          </Card>
        </div>
      </main>
      <Footer />
    </div>
  );
}
