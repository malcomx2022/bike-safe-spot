import { useState, useEffect } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Loader2, Save, X } from 'lucide-react';
import { api } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';
import { z } from 'zod';

const conciergeSchema = z.object({
  name: z.string().min(3, "Le nom doit contenir au moins 3 caractères").max(100),
  address: z.string().min(5, "L'adresse doit contenir au moins 5 caractères").max(200),
  city: z.string().min(2, "La ville doit contenir au moins 2 caractères").max(100),
  postal_code: z.string().regex(/^\d{5}$/, "Code postal invalide (5 chiffres)"),
  description: z.string().max(1000, "Description trop longue (max 1000 caractères)").optional(),
  capacity: z.number().min(1, "Capacité minimum: 1").max(100, "Capacité maximum: 100"),
  hourly_rate: z.number().min(0.5, "Tarif minimum: 0.50€").max(50, "Tarif maximum: 50€"),
  daily_rate: z.number().min(1, "Tarif minimum: 1€").max(200, "Tarif maximum: 200€"),
  weekly_rate: z.number().min(0).max(2000).optional(),
  monthly_rate: z.number().min(0).max(10000).optional(),
  cancellation_cutoff_hours: z.number().int().min(0).max(720),
  cancellation_fee_rate_pct: z.number().min(0).max(100),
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

export default function OwnerConciergeForm() {
  const { id } = useParams();
  const { user, userRole, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);
  const [loadingData, setLoadingData] = useState(!!id);
  
  const [formData, setFormData] = useState({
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
    latitude: 48.8566,
    longitude: 2.3522,
  });
  
  const [selectedAmenities, setSelectedAmenities] = useState<string[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (id && user) {
      fetchConcierge();
    }
  }, [id, user]);

  const fetchConcierge = async () => {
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
          latitude: Number(data.latitude),
          longitude: Number(data.longitude),
        });
        setSelectedAmenities(data.amenities || []);
      }
    } catch (error: any) {
      toast({
        variant: "destructive",
        title: "Erreur",
        description: "Impossible de charger la conciergerie",
      });
      navigate('/owner/concierges');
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
        latitude: formData.latitude,
        longitude: formData.longitude,
      };

      if (id) {
        await api.updateConcierge(id, payload);
        toast({ title: "Succès", description: "Conciergerie mise à jour avec succès" });
      } else {
        await api.createConcierge(payload);
        toast({ title: "Succès", description: "Conciergerie créée avec succès" });
      }

      navigate('/owner/concierges');
    } catch (error: any) {
      if (error instanceof z.ZodError) {
        const newErrors: Record<string, string> = {};
        error.errors.forEach((err) => {
          if (err.path) {
            newErrors[err.path[0]] = err.message;
          }
        });
        setErrors(newErrors);
      } else {
        toast({
          variant: "destructive",
          title: "Erreur",
          description: error.message || "Impossible de sauvegarder la conciergerie",
        });
      }
    } finally {
      setLoading(false);
    }
  };

  const toggleAmenity = (amenity: string) => {
    setSelectedAmenities(prev =>
      prev.includes(amenity)
        ? prev.filter(a => a !== amenity)
        : [...prev, amenity]
    );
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

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="owner" />
      <div className="container mx-auto px-4 py-8 max-w-3xl">
        <div className="mb-6">
          <Button
            variant="ghost"
            onClick={() => navigate('/owner/concierges')}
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
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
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
                    onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                    placeholder="123 Rue de la République"
                  />
                  {errors.address && <p className="text-sm text-destructive">{errors.address}</p>}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="city">Ville *</Label>
                  <Input
                    id="city"
                    value={formData.city}
                    onChange={(e) => setFormData({ ...formData, city: e.target.value })}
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
                  onChange={(e) => setFormData({ ...formData, postal_code: e.target.value })}
                  placeholder="75001"
                  maxLength={5}
                />
                {errors.postal_code && <p className="text-sm text-destructive">{errors.postal_code}</p>}
              </div>

              <div className="space-y-2">
                <Label htmlFor="description">Description</Label>
                <Textarea
                  id="description"
                  value={formData.description}
                  onChange={(e) => setFormData({ ...formData, description: e.target.value })}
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
                  onChange={(e) => setFormData({ ...formData, capacity: parseInt(e.target.value) || 0 })}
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
                    onChange={(e) => setFormData({ ...formData, hourly_rate: parseFloat(e.target.value) || 0 })}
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
                    onChange={(e) => setFormData({ ...formData, daily_rate: parseFloat(e.target.value) || 0 })}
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
                    onChange={(e) => setFormData({ ...formData, weekly_rate: parseFloat(e.target.value) || 0 })}
                    placeholder="0 = non proposé"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="monthly_rate">Tarif mensuel (€) — optionnel</Label>
                  <Input
                    id="monthly_rate"
                    type="number"
                    step="1"
                    min="0"
                    value={formData.monthly_rate}
                    onChange={(e) => setFormData({ ...formData, monthly_rate: parseFloat(e.target.value) || 0 })}
                    placeholder="0 = non proposé"
                  />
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
                      setFormData({ ...formData, cancellation_cutoff_hours: parseInt(e.target.value) || 0 })
                    }
                  />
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
                      setFormData({ ...formData, cancellation_fee_rate_pct: parseFloat(e.target.value) || 0 })
                    }
                  />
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

          <div className="flex gap-4 mt-6">
            <Button
              type="submit"
              disabled={loading}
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
              onClick={() => navigate('/owner/concierges')}
            >
              <X className="w-4 h-4 mr-2" />
              Annuler
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
