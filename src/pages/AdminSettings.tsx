import { useCallback, useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { api, ApiError } from '@/lib/api';
import type { PlatformSettingsDTO } from '@/lib/apiTypes';

const FLAGS = [
  {
    key: 'passes_enabled',
    label: 'Pass',
    hint: 'Parcours « Prendre un pass » sur l’accueil et la page /pass.',
  },
  {
    key: 'hourly_enabled',
    label: 'Accès à l’heure',
    hint: 'Réservations de moins de 24 h. Désactivé, l’API les refuse.',
  },
] as const;

const RATES = [
  { key: 'suggested_monthly_rate', label: 'Tarif mensuel proposé (€)', min: 0, max: 10000, step: 0.01 },
  { key: 'suggested_daily_rate', label: 'Tarif journalier proposé (€)', min: 1, max: 200, step: 0.01 },
  { key: 'employer_per_employee_price', label: 'Employeur : prix par salarié et par mois (€)', min: 0, max: 1000, step: 0.01 },
  { key: 'employer_min_employees', label: 'Employeur : effectif minimum facturé', min: 1, max: 100000, step: 1 },
  { key: 'host_cancel_penalty_rate', label: 'Annulation par l’hôte : pénalité, part du montant (0,15 = 15 %)', min: 0, max: 1, step: 0.01 },
  { key: 'host_cancel_penalty_min', label: 'Annulation par l’hôte : pénalité minimale (€)', min: 0, max: 1000, step: 0.01 },
  { key: 'host_cancel_penalty_max', label: 'Annulation par l’hôte : pénalité maximale (€)', min: 0, max: 1000, step: 0.01 },
] as const;

// Lot AK (D7) : médiateur de la consommation (Code de la consommation L612-1), affiché au pied de
// page, sur la page des litiges et dans l'email de décision d'un litige.
const MEDIATOR = [
  { key: 'mediator_name', label: 'Nom du médiateur', placeholder: 'Nom tel qu’inscrit sur la liste de la CECMC' },
  { key: 'mediator_url', label: 'Site du médiateur (https)', placeholder: 'https://…' },
  { key: 'mediator_address', label: 'Adresse postale du médiateur', placeholder: 'Facultatif' },
] as const;

export default function AdminSettings() {
  const { user, userRole, loading: authLoading } = useAuth();
  const { toast } = useToast();
  const [saved, setSaved] = useState<PlatformSettingsDTO | null>(null);
  const [form, setForm] = useState<PlatformSettingsDTO | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    setLoadError(null);
    api.getConfig().then(
      (config) => {
        setSaved(config);
        setForm(config);
      },
      (error) =>
        setLoadError(error instanceof ApiError ? error.message : 'Impossible de charger les réglages.'),
    );
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (authLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }
  if (!user || userRole !== 'admin') return <Navigate to="/" replace />;

  // N'envoie que ce qui a changé : chaque clé modifiée est tracée au journal d'audit.
  const changes: Partial<PlatformSettingsDTO> =
    form && saved
      ? Object.fromEntries(
          Object.entries(form).filter(([key, value]) => saved[key as keyof PlatformSettingsDTO] !== value),
        )
      : {};
  const hasChanges = Object.keys(changes).length > 0;

  const save = async () => {
    setSaving(true);
    try {
      const next = await api.updateConfig(changes);
      setSaved(next);
      setForm(next);
      toast({ title: 'Réglages enregistrés' });
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Échec de l’enregistrement',
        description: error instanceof ApiError ? error.message : 'Réessayez dans un instant.',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="admin" />
      <main id="contenu" className="container mx-auto px-4 py-8 max-w-2xl space-y-6">
        <h1 className="text-2xl font-bold">Réglages de la plateforme</h1>

        {loadError ? (
          // Lot C : l'erreur s'affichait sans moyen de relancer le chargement.
          <div className="space-y-3">
            <p role="alert" className="text-destructive">
              {loadError}
            </p>
            <Button variant="outline" onClick={load}>
              Réessayer
            </Button>
          </div>
        ) :  !form ? (
          <Loader2 className="w-6 h-6 animate-spin" aria-label="Chargement des réglages" />
        ) : (
          <>
            <Card>
              <CardHeader>
                <CardTitle>Parcours</CardTitle>
                <CardDescription>Effet immédiat, sans redéploiement.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {FLAGS.map(({ key, label, hint }) => (
                  <div key={key} className="flex items-start justify-between gap-4">
                    <div>
                      <Label htmlFor={key}>{label}</Label>
                      <p className="text-sm text-muted-foreground">{hint}</p>
                    </div>
                    <Switch
                      id={key}
                      checked={form[key]}
                      onCheckedChange={(checked) => setForm({ ...form, [key]: checked })}
                    />
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Tarifs proposés</CardTitle>
                <CardDescription>
                  Pré-remplis à la création d’un site et repris par l’estimation de la page Employeurs ;
                  chaque propriétaire reste libre de ses prix.
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-4 sm:grid-cols-2">
                {RATES.map(({ key, label, min, max, step }) => (
                  <div key={key} className="space-y-2">
                    <Label htmlFor={key}>{label}</Label>
                    <Input
                      id={key}
                      type="number"
                      step={step}
                      min={min}
                      max={max}
                      value={form[key]}
                      onChange={(e) => setForm({ ...form, [key]: Number(e.target.value) })}
                    />
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Médiateur de la consommation</CardTitle>
                <CardDescription>
                  Obligatoire avant la mise en ligne : un médiateur référencé par la CECMC, auquel la
                  plateforme adhère. Affiché au pied de page, sur la page des litiges et dans les
                  décisions de litige.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {MEDIATOR.map(({ key, label, placeholder }) => (
                  <div key={key} className="space-y-2">
                    <Label htmlFor={key}>{label}</Label>
                    <Input
                      id={key}
                      type={key === 'mediator_url' ? 'url' : 'text'}
                      maxLength={key === 'mediator_name' ? 200 : 300}
                      placeholder={placeholder}
                      value={form[key]}
                      onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                    />
                  </div>
                ))}
              </CardContent>
            </Card>

            <p className="text-sm text-muted-foreground">
              Le taux de commission se règle dans{' '}
              <Link to="/admin/commissions" className="underline">
                Commissions
              </Link>{' '}
              (versionné et justifié).
            </p>

            <Button onClick={save} disabled={saving || !hasChanges}>
              {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              Enregistrer
            </Button>
          </>
        )}
      </main>
    </div>
  );
}
