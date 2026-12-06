import { useState, useEffect } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Loader2, Save, X, ImagePlus, Trash2, MapPin, Search } from 'lucide-react';
import { api, assetUrl, ApiError } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';
import { useGeocode, geocodingEnabled } from '@/hooks/useGeocode';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { z } from 'zod';
import { ErrorState } from '@/components/shared/States';

const conciergeSchema = z
  .object({
    name: z.string().min(3, "Le nom doit contenir au moins 3 caractères").max(100),
    address: z.string().min(5, "L'adresse doit contenir au moins 5 caractères").max(200),
    city: z.string().min(2, "La ville doit contenir au moins 2 caractères").max(100),
    postal_code: z.string().regex(/^\d{5}$/, "Code postal invalide (5 chiffres)"),
    description: z.string().max(1000, "Description trop longue (max 1000 caractères)").optional(),
    capacity: z.number().min(1, "Capacité minimum: 1").max(100, "Capacité maximum: 100"),
    hourly_rate: z.number().min(0.5, "Tarif minimum: 0.50€").max(50, "Tarif maximum: 50€"),
    daily_rate: z.number().min(1, "Tarif minimum: 1€").max(200, "Tarif maximum: 200€"),
    weekly_rate: z.number().min(0).max(2000, "Tarif hebdomadaire maximum: 2000€").optional(),
    monthly_rate: z.number().min(0).max(10000, "Tarif mensuel maximum: 10000€").optional(),
    cancellation_cutoff_hours: z
      .number()
      .int()
      .min(0)
      .max(720, "Délai maximum: 720 h (30 jours)"),
    cancellation_fee_rate_pct: z.number().min(0).max(100, "Les frais ne peuvent pas dépasser 100%"),
    // La position est indispensable : la découverte se fait par la carte et par
    // le tri sur la distance. Sans elle, la fiche est introuvable.
    latitude: z
      .number({ error: 'Localisez votre adresse pour placer la conciergerie' })
      .min(-90)
      .max(90),
    longitude: z
      .number({ error: 'Localisez votre adresse pour placer la conciergerie' })
      .min(-180)
      .max(180),
  })
  // Le prix retenu par le serveur dépend du palier atteint : un palier moins
  // cher que le précédent ferait baisser la facture quand la durée augmente.
  .superRefine((v, ctx) => {
    if (v.daily_rate < v.hourly_rate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['daily_rate'],
        message: 'Le tarif journalier doit être au moins égal au tarif horaire.',
      });
    }
    if (v.weekly_rate && v.weekly_rate > 0 && v.weekly_rate < v.daily_rate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['weekly_rate'],
        message: 'Le tarif hebdomadaire doit être au moins égal au tarif journalier.',
      });
    }
    if (v.monthly_rate && v.monthly_rate > 0) {
      const floor = v.weekly_rate && v.weekly_rate > 0 ? v.weekly_rate : v.daily_rate;
      if (v.monthly_rate < floor) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['monthly_rate'],
          message: 'Le tarif mensuel doit être au moins égal au tarif de la période plus courte.',
        });
      }
    }
  });

const AMENITIES_OPTIONS = [
  "Surveillance 24/7",
  "Casiers sécurisés",
  "Station de réparation",
  "Gonflage gratuit",
  "Vestiaires",
  "Douches",
  "Casiers",
  "WiFi gratuit",
  "Abri couvert",
  "Accès électricité",
  "Recharge vélo électrique",
];

const INITIAL_FORM = {
  name: '',
  address: '',
  city: '',
  postal_code: '',
  description: '',
  capacity: 5,
  hourly_rate: 2,
  daily_rate: 10,
  weekly_rate: 0,
  monthly_rate: 0,
  cancellation_cutoff_hours: 24,
  cancellation_fee_rate_pct: 0,
  // Volontairement vides : les pré-remplir avec Paris plaçait toutes les
  // conciergeries créées place du Châtelet, quelle que soit leur adresse.
  latitude: null as number | null,
  longitude: null as number | null,
};

export default function OwnerConciergeForm() {
  const { id } = useParams();
  const { user, userRole, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);
  const [loadingData, setLoadingData] = useState(!!id);
  // Lot H : une fiche qu'on n'a pas pu relire ne s'affiche pas en formulaire vide —
  // l'enregistrer effacerait photos, description, équipements et tarifs.
  const [loadError, setLoadError] = useState<string | null>(null);
  
  const [formData, setFormData] = useState(INITIAL_FORM);
  
  const [selectedAmenities, setSelectedAmenities] = useState<string[]>([]);
  const [images, setImages] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [dirty, setDirty] = useState(false);
  // P1-12 : une fiche en ligne repasse en validation si son contenu validé change.
  const [wasApproved, setWasApproved] = useState(false);
  const [leaveTarget, setLeaveTarget] = useState<string | null>(null);
  const [placeQuery, setPlaceQuery] = useState('');
  const { results: placeResults, failed: geocodeFailed } = useGeocode(placeQuery);

  // Dépendre de l'identifiant, pas de l'objet `user` : une nouvelle référence à
  // chaque rendu relancerait le chargement en boucle.
  const userId = user?.id;
  useEffect(() => {
    if (id && userId) {
      fetchConcierge();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, userId]);

  // Création : propose les tarifs plateforme (pass mensuel, journée) sur les champs
  // que le propriétaire n'a pas encore touchés. Sans réponse, les valeurs locales restent.
  useEffect(() => {
    if (id) return;
    api.getConfig().then(
      (c) =>
        setFormData((prev) => ({
          ...prev,
          daily_rate: prev.daily_rate === INITIAL_FORM.daily_rate ? c.suggested_daily_rate : prev.daily_rate,
          monthly_rate:
            prev.monthly_rate === INITIAL_FORM.monthly_rate ? c.suggested_monthly_rate : prev.monthly_rate,
        })),
      () => {},
    );
  }, [id]);

  // Avertissement natif à la fermeture de l'onglet tant qu'une saisie n'est pas
  // enregistrée (photos envoyées, équipements cochés, tarifs saisis).
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  /** Met à jour un champ et marque le formulaire comme modifié. */
  const update = (patch: Partial<typeof formData>) => {
    setFormData((prev) => ({ ...prev, ...patch }));
    setDirty(true);
  };

  /** Navigation sortante : demande confirmation si une saisie serait perdue. */
  const leave = (to: string) => {
    if (dirty) setLeaveTarget(to);
    else navigate(to);
  };

  const fetchConcierge = async () => {
    setLoadingData(true);
    setLoadError(null);
    try {
      const data = await api.getConcierge(id!);

      if (data) {
        setFormData({
          name: data.name,
          address: data.address,
          city: data.city,
          postal_code: data.postal_code,
          description: data.description || '',
          capacity: data.capacity,
          hourly_rate: Number(data.hourly_rate),
          daily_rate: Number(data.daily_rate),
          weekly_rate: data.weekly_rate ? Number(data.weekly_rate) : 0,
          monthly_rate: data.monthly_rate ? Number(data.monthly_rate) : 0,
          cancellation_cutoff_hours: data.cancellation_cutoff_hours ?? 24,
          cancellation_fee_rate_pct: Math.round(Number(data.cancellation_fee_rate ?? 0) * 100),
          // `Number(null)` vaut 0 : une fiche sans coordonnées se retrouvait
          // enregistrée au large du golfe de Guinée.
          latitude: data.latitude != null ? Number(data.latitude) : null,
          longitude: data.longitude != null ? Number(data.longitude) : null,
        });
        setSelectedAmenities(data.amenities || []);
        setImages(data.images || []);
        setWasApproved(data.approval_status === 'approved');
      }
    } catch (error) {
      // Une coupure passagère ne doit pas éjecter le propriétaire de la page, mais
      // le formulaire reste masqué tant que la fiche n'est pas relue.
      setLoadError(error instanceof ApiError ? error.message : "Impossible de charger la conciergerie.");
    } finally {
      setLoadingData(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});

    try {
      // Validate form data
      const validatedData = conciergeSchema.parse({
        ...formData,
        description: formData.description || undefined,
      });

      setLoading(true);

      const payload = {
        name: validatedData.name,
        address: validatedData.address,
        city: validatedData.city,
        postal_code: validatedData.postal_code,
        description: validatedData.description || null,
        capacity: validatedData.capacity,
        hourly_rate: validatedData.hourly_rate,
        daily_rate: validatedData.daily_rate,
        weekly_rate: validatedData.weekly_rate ? validatedData.weekly_rate : null,
        monthly_rate: validatedData.monthly_rate ? validatedData.monthly_rate : null,
        cancellation_cutoff_hours: validatedData.cancellation_cutoff_hours,
        cancellation_fee_rate: validatedData.cancellation_fee_rate_pct / 100,
        amenities: selectedAmenities,
        images,
        latitude: validatedData.latitude,
        longitude: validatedData.longitude,
      };

      if (id) {
        const updated = await api.updateConcierge(id, payload);
        if (wasApproved && updated?.approval_status === 'pending') {
          toast({
            title: "Modifications enregistrées",
            description:
              "Votre fiche repasse en validation : elle est retirée de la recherche jusqu'à l'accord de notre équipe.",
          });
        } else {
          toast({ title: "Succès", description: "Conciergerie mise à jour avec succès" });
        }
      } else {
        await api.createConcierge(payload);
        toast({ title: "Succès", description: "Conciergerie créée avec succès" });
      }

      setDirty(false);
      navigate('/owner/concierges');
    } catch (error) {
      if (error instanceof z.ZodError) {
        const newErrors: Record<string, string> = {};
        error.issues.forEach((err) => {
          if (err.path[0] !== undefined) {
            newErrors[String(err.path[0])] = err.message;
          }
        });
        setErrors(newErrors);
      } else {
        toast({
          variant: "destructive",
          title: "Erreur",
          description:
            error instanceof ApiError
              ? error.message
              : "Impossible de sauvegarder la conciergerie",
        });
      }
    } finally {
      setLoading(false);
    }
  };

  const toggleAmenity = (amenity: string) => {
    setDirty(true);
    setSelectedAmenities(prev =>
      prev.includes(amenity)
        ? prev.filter(a => a !== amenity)
        : [...prev, amenity]
    );
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = ''; // allow re-selecting the same file
    if (files.length === 0) return;
    if (images.length + files.length > 8) {
      toast({ variant: 'destructive', title: 'Trop de photos', description: '8 photos maximum par conciergerie.' });
      return;
    }
    setUploading(true);
    try {
      const urls = await api.uploadImages(files);
      setImages((prev) => [...prev, ...urls]);
      setDirty(true);
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Envoi impossible',
        description: error instanceof ApiError ? error.message : "L'envoi de l'image a échoué",
      });
    } finally {
      setUploading(false);
    }
  };

  const removeImage = (url: string) => {
    setImages((prev) => prev.filter((u) => u !== url));
    setDirty(true);
  };

  if (authLoading || loadingData) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }

  if (!user || userRole !== 'owner') {
    return <Navigate to="/" replace />;
  }

  if (id && loadError) {
    return (
      <div className="min-h-screen bg-background">
        <Navigation userType="owner" />
        <main id="contenu" className="container mx-auto px-4 py-8 max-w-3xl">
          <h1 className="text-4xl font-bold mb-2">Modifier la conciergerie</h1>
          <ErrorState
            title="Fiche indisponible"
            message={loadError}
            onRetry={fetchConcierge}
          />
          <div className="text-center">
            <Button variant="ghost" onClick={() => navigate('/owner/concierges')}>
              ← Retour à mes conciergeries
            </Button>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="owner" />
      <main id="contenu" className="container mx-auto px-4 py-8 max-w-3xl">
        <div className="mb-6">
          <Button
            variant="ghost"
            onClick={() => leave('/owner/concierges')}
            className="mb-4"
          >
            ← Retour à mes conciergeries
          </Button>
          <h1 className="text-4xl font-bold mb-2">
            {id ? 'Modifier la conciergerie' : 'Nouvelle conciergerie'}
          </h1>
          <p className="text-muted-foreground">
            Renseignez les informations de votre espace de stationnement vélo
          </p>
        </div>

        {wasApproved && (
          <p className="mb-6 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900" role="note">
            Cette fiche est en ligne. Modifier son nom, sa description, son adresse, ses photos ou ses
            tarifs la renverra en validation : elle sera retirée de la recherche, et ne pourra plus être
            réservée, jusqu'à l'accord de notre équipe. La capacité, les équipements et la politique
            d'annulation se modifient sans relecture.
          </p>
        )}

        <form onSubmit={handleSubmit}>
          <Card>
            <CardHeader>
              <CardTitle>Informations générales</CardTitle>
              <CardDescription>Détails de votre conciergerie</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="space-y-2">
                <Label htmlFor="name">Nom de la conciergerie *</Label>
                <Input
                  id="name"
                  value={formData.name}
                  onChange={(e) => update({ name: e.target.value })}
                  placeholder="Ex: Conciergerie Centre-Ville"
                />
                {errors.name && <p className="text-sm text-destructive">{errors.name}</p>}
              </div>

              <div className="grid md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="address">Adresse *</Label>
                  <Input
                    id="address"
                    value={formData.address}
                    onChange={(e) => update({ address: e.target.value })}
                    placeholder="123 Rue de la République"
                  />
                  {errors.address && <p className="text-sm text-destructive">{errors.address}</p>}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="city">Ville *</Label>
                  <Input
                    id="city"
                    value={formData.city}
                    onChange={(e) => update({ city: e.target.value })}
                    placeholder="Paris"
                  />
                  {errors.city && <p className="text-sm text-destructive">{errors.city}</p>}
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="postal_code">Code postal *</Label>
                <Input
                  id="postal_code"
                  value={formData.postal_code}
                  onChange={(e) => update({ postal_code: e.target.value })}
                  placeholder="75001"
                  maxLength={5}
                />
                {errors.postal_code && <p className="text-sm text-destructive">{errors.postal_code}</p>}
              </div>

              <div className="space-y-3 rounded-md border p-4">
                <div className="flex items-center gap-2">
                  <MapPin className="w-4 h-4 text-bike-blue" />
                  <Label className="font-medium">Position sur la carte *</Label>
                </div>
                <p className="text-xs text-muted-foreground">
                  Les cyclistes trouvent votre conciergerie par la carte et par la distance :
                  sans position exacte, elle est introuvable.
                </p>

                {geocodingEnabled() && (
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <Input
                      id="place-search"
                      aria-label="Localiser l'adresse"
                      className="pl-9"
                      placeholder="Localiser l'adresse…"
                      value={placeQuery}
                      onChange={(e) => setPlaceQuery(e.target.value)}
                    />
                    {geocodeFailed && (
                      <p className="px-3 py-2 text-xs text-muted-foreground">
                        La recherche d'adresse est momentanément indisponible ; saisissez
                        l'adresse et les coordonnées à la main.
                      </p>
                    )}
                    {placeResults.length > 0 && (
                      <div className="absolute z-20 mt-1 w-full rounded-md border bg-popover shadow-md">
                        {placeResults.map((r) => (
                          <button
                            key={r.id}
                            type="button"
                            className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-accent"
                            onClick={() => {
                              update({ latitude: r.lat, longitude: r.lng });
                              setPlaceQuery('');
                            }}
                          >
                            <MapPin className="w-4 h-4 text-bike-blue" />
                            {r.name}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <div className="grid md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="latitude">Latitude *</Label>
                    <Input
                      id="latitude"
                      type="number"
                      step="any"
                      value={formData.latitude ?? ''}
                      onChange={(e) =>
                        update({ latitude: e.target.value === '' ? null : parseFloat(e.target.value) })
                      }
                      placeholder="45.7640"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="longitude">Longitude *</Label>
                    <Input
                      id="longitude"
                      type="number"
                      step="any"
                      value={formData.longitude ?? ''}
                      onChange={(e) =>
                        update({ longitude: e.target.value === '' ? null : parseFloat(e.target.value) })
                      }
                      placeholder="4.8357"
                    />
                  </div>
                </div>
                {(errors.latitude || errors.longitude) && (
                  <p className="text-sm text-destructive">{errors.latitude || errors.longitude}</p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="description">Description</Label>
                <Textarea
                  id="description"
                  value={formData.description}
                  onChange={(e) => update({ description: e.target.value })}
                  placeholder="Décrivez votre espace, les services proposés..."
                  rows={4}
                />
                {errors.description && <p className="text-sm text-destructive">{errors.description}</p>}
              </div>
            </CardContent>
          </Card>

          <Card className="mt-6">
            <CardHeader>
              <CardTitle>Capacité et tarifs</CardTitle>
              <CardDescription>Définissez votre capacité d'accueil et vos tarifs</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="space-y-2">
                <Label htmlFor="capacity">Capacité (nombre de vélos) *</Label>
                <Input
                  id="capacity"
                  type="number"
                  min="1"
                  max="100"
                  value={formData.capacity}
                  onChange={(e) => update({ capacity: parseInt(e.target.value) || 0 })}
                />
                {errors.capacity && <p className="text-sm text-destructive">{errors.capacity}</p>}
              </div>

              <div className="grid md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="hourly_rate">Tarif horaire (€) *</Label>
                  <Input
                    id="hourly_rate"
                    type="number"
                    step="0.5"
                    min="0.5"
                    max="50"
                    value={formData.hourly_rate}
                    onChange={(e) => update({ hourly_rate: parseFloat(e.target.value) || 0 })}
                  />
                  {errors.hourly_rate && <p className="text-sm text-destructive">{errors.hourly_rate}</p>}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="daily_rate">Tarif journalier (€) *</Label>
                  <Input
                    id="daily_rate"
                    type="number"
                    step="1"
                    min="1"
                    max="200"
                    value={formData.daily_rate}
                    onChange={(e) => update({ daily_rate: parseFloat(e.target.value) || 0 })}
                  />
                  {errors.daily_rate && <p className="text-sm text-destructive">{errors.daily_rate}</p>}
                </div>
              </div>

              <div className="grid md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="weekly_rate">Tarif hebdomadaire (€) — optionnel</Label>
                  <Input
                    id="weekly_rate"
                    type="number"
                    step="1"
                    min="0"
                    value={formData.weekly_rate}
                    onChange={(e) => update({ weekly_rate: parseFloat(e.target.value) || 0 })}
                    placeholder="0 = non proposé"
                  />
                  {errors.weekly_rate && (
                    <p className="text-sm text-destructive">{errors.weekly_rate}</p>
                  )}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="monthly_rate">Tarif mensuel (€) — optionnel</Label>
                  <Input
                    id="monthly_rate"
                    type="number"
                    step="1"
                    min="0"
                    value={formData.monthly_rate}
                    onChange={(e) => update({ monthly_rate: parseFloat(e.target.value) || 0 })}
                    placeholder="0 = non proposé"
                  />
                  {errors.monthly_rate && (
                    <p className="text-sm text-destructive">{errors.monthly_rate}</p>
                  )}
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                Le prix est calculé automatiquement selon la durée : horaire, puis journalier, hebdomadaire
                et mensuel dès que le tarif correspondant est renseigné.
              </p>
            </CardContent>
          </Card>

          <Card className="mt-6">
            <CardHeader>
              <CardTitle>Politique d'annulation</CardTitle>
              <CardDescription>Conditions d'annulation pour les cyclistes</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="grid md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="cancellation_cutoff_hours">Annulation gratuite jusqu'à (heures avant le début)</Label>
                  <Input
                    id="cancellation_cutoff_hours"
                    type="number"
                    min="0"
                    max="720"
                    value={formData.cancellation_cutoff_hours}
                    onChange={(e) =>
                      update({ cancellation_cutoff_hours: parseInt(e.target.value) || 0 })
                    }
                  />
                  {errors.cancellation_cutoff_hours && (
                    <p className="text-sm text-destructive">{errors.cancellation_cutoff_hours}</p>
                  )}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="cancellation_fee_rate_pct">Frais d'annulation tardive (% du montant)</Label>
                  <Input
                    id="cancellation_fee_rate_pct"
                    type="number"
                    min="0"
                    max="100"
                    value={formData.cancellation_fee_rate_pct}
                    onChange={(e) =>
                      update({ cancellation_fee_rate_pct: parseFloat(e.target.value) || 0 })
                    }
                  />
                  {errors.cancellation_fee_rate_pct && (
                    <p className="text-sm text-destructive">{errors.cancellation_fee_rate_pct}</p>
                  )}
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                Une annulation plus de {formData.cancellation_cutoff_hours} h avant le début est intégralement
                remboursée ; au-delà, {formData.cancellation_fee_rate_pct}% du montant est retenu.
              </p>
            </CardContent>
          </Card>

          <Card className="mt-6">
            <CardHeader>
              <CardTitle>Équipements disponibles</CardTitle>
              <CardDescription>Sélectionnez les services proposés</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                {AMENITIES_OPTIONS.map((amenity) => (
                  <Button
                    key={amenity}
                    type="button"
                    variant={selectedAmenities.includes(amenity) ? "default" : "outline"}
                    size="sm"
                    onClick={() => toggleAmenity(amenity)}
                    className="justify-start"
                  >
                    {amenity}
                  </Button>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card className="mt-6">
            <CardHeader>
              <CardTitle>Photos</CardTitle>
              <CardDescription>
                Ajoutez jusqu'à 8 photos (JPEG, PNG, WebP — 5 Mo max). La première sert de vignette.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {images.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                  {images.map((url, index) => (
                    <div key={url} className="relative group aspect-square rounded-lg overflow-hidden border">
                      <img src={assetUrl(url)} alt={`Photo ${index + 1}`} className="w-full h-full object-cover" />
                      {index === 0 && (
                        <span className="absolute bottom-1 left-1 text-[10px] px-1.5 py-0.5 rounded bg-black/60 text-white">
                          Vignette
                        </span>
                      )}
                      <Button
                        type="button"
                        variant="destructive"
                        size="icon"
                        className="absolute top-1 right-1 h-7 w-7 opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:opacity-100 transition-opacity"
                        onClick={() => removeImage(url)}
                        aria-label="Supprimer la photo"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
              <div>
                <input
                  id="image-upload"
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  multiple
                  className="hidden"
                  onChange={handleImageUpload}
                  disabled={uploading || images.length >= 8}
                />
                <Label
                  htmlFor="image-upload"
                  className="inline-flex items-center gap-2 cursor-pointer rounded-md border border-input bg-background px-4 py-2 text-sm font-medium hover:bg-accent hover:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50"
                  data-disabled={uploading || images.length >= 8 ? '' : undefined}
                >
                  {uploading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Envoi en cours...
                    </>
                  ) : (
                    <>
                      <ImagePlus className="h-4 w-4" />
                      Ajouter des photos
                    </>
                  )}
                </Label>
                {images.length >= 8 && (
                  <p className="text-xs text-muted-foreground mt-2">Limite de 8 photos atteinte.</p>
                )}
              </div>
            </CardContent>
          </Card>

          <div className="flex gap-4 mt-6">
            <Button
              type="submit"
              disabled={loading || uploading}
              className="flex-1"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Enregistrement...
                </>
              ) : (
                <>
                  <Save className="w-4 h-4 mr-2" />
                  {id ? 'Mettre à jour' : 'Créer la conciergerie'}
                </>
              )}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => leave('/owner/concierges')}
            >
              <X className="w-4 h-4 mr-2" />
              Annuler
            </Button>
          </div>
        </form>

        <AlertDialog open={leaveTarget !== null} onOpenChange={(open) => !open && setLeaveTarget(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Quitter sans enregistrer ?</AlertDialogTitle>
              <AlertDialogDescription>
                Vos modifications, y compris les photos envoyées et les équipements sélectionnés,
                seront perdues.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Continuer la saisie</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => {
                  const to = leaveTarget!;
                  setLeaveTarget(null);
                  setDirty(false);
                  navigate(to);
                }}
              >
                Quitter sans enregistrer
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </main>
    </div>
  );
}
