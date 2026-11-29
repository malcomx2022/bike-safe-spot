import { lazy, Suspense, useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CalendarIcon, MapPin, Clock, Euro, Shield, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Concierge } from '@/hooks/useConcierges';
import { useConfig } from '@/hooks/useConfig';
import { api, ApiError, assetUrl } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';
import { useReservations } from '@/hooks/useReservations';
import { useReviews } from '@/hooks/useReviews';
import RatingDisplay from '@/components/RatingDisplay';
import ReviewsList from '@/components/ReviewsList';

// Stripe.js ne se charge qu'au paiement d'un pass : cette fiche vit sur la page d'accueil.
const StripePaymentDialog = lazy(() =>
  import('@/components/StripePaymentDialog').then((m) => ({ default: m.StripePaymentDialog })),
);

interface ConciergeDetailProps {
  concierge: Concierge;
  onClose: () => void;
}

type Formula = 'monthly' | 'yearly' | 'day' | 'custom';
type Subscription = 'monthly' | 'yearly';

/**
 * Pass mensuel et annuel : abonnements Stripe (lot B3), qui commencent tout de suite et se
 * renouvellent jusqu'à résiliation (`POST /api/passes`, prix fixé par le serveur).
 * Pass journée : réservation ordinaire de 24 h, au palier journalier de `computeTotal`.
 */
const PASS_DAYS: Record<Exclude<Formula, 'custom'>, number> = { monthly: 30, yearly: 365, day: 1 };
/** Mensualités facturées par période — même règle que `passPrice` côté serveur (D1). */
const PASS_MONTHS: Record<Subscription, number> = { monthly: 1, yearly: 10 };
const DAY_MS = 86_400_000;
const isSubscription = (f: Formula): f is Subscription => f === 'monthly' || f === 'yearly';

const formatDateTime = (d: Date) =>
  new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(d);

export default function ConciergeDetail({ concierge, onClose }: ConciergeDetailProps) {
  const navigate = useNavigate();
  const config = useConfig();
  const passesEnabled = config?.passes_enabled !== false;
  const hourlyEnabled = config?.hourly_enabled !== false;
  // Sans tarif mensuel, 30 jours seraient facturés au jour : ce ne serait pas un pass.
  const hasMonthly = Number(concierge.monthly_rate) > 0;

  const [chosen, setChosen] = useState<Formula>(hasMonthly ? 'monthly' : 'custom');
  // Un abonnement commence à la souscription : instant figé à l'ouverture de la fiche.
  const [openedAt] = useState(() => new Date());
  const [pickedStart, setStartDate] = useState<Date>();
  const [endDate, setEndDate] = useState<Date>();
  const [specialRequests, setSpecialRequests] = useState('');
  const { createReservation } = useReservations();
  const { user } = useAuth();
  const { toast } = useToast();
  const [passPayment, setPassPayment] = useState<{
    clientSecret: string;
    publishableKey: string;
    amountLabel: string;
  } | null>(null);
  const {
    reviews,
    averageRating,
    totalReviews,
    loading: reviewsLoading,
    error: reviewsError,
    refetch: refetchReviews,
  } = useReviews(concierge.id);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [availability, setAvailability] = useState<{ available: number } | null>(null);
  const [checkingAvail, setCheckingAvail] = useState(false);
  const [availVersion, setAvailVersion] = useState(0);

  // Pass coupé par l'admin, ou formule absente de ce site : retour au sur-mesure.
  const formula: Formula =
    !passesEnabled || (isSubscription(chosen) && !hasMonthly) ? 'custom' : chosen;
  const subscription = isSubscription(formula) ? formula : null;
  const startDate = subscription ? openedAt : pickedStart;
  const end =
    formula === 'custom'
      ? endDate
      : startDate && new Date(startDate.getTime() + PASS_DAYS[formula] * DAY_MS);
  const endMs = end?.getTime();
  const validWindow = !!startDate && endMs !== undefined && endMs > startDate.getTime();
  const billedHours = validWindow ? Math.ceil((endMs - startDate.getTime()) / 3_600_000) : 0;
  // Même seuil que le serveur, qui refuserait ce créneau (403).
  const hourlyBlocked = validWindow && !hourlyEnabled && billedHours < 24;

  // Échap ferme le modal, comme le bouton « Fermer ».
  // Pendant le paiement, Échap appartient au formulaire de carte.
  const paying = passPayment !== null;
  useEffect(() => {
    if (paying) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, paying]);

  // Live push: refresh availability when the server signals a change (SSE).
  useEffect(() => {
    const es = new EventSource(api.availabilityStreamUrl(concierge.id));
    const bump = () => setAvailVersion((v) => v + 1);
    es.addEventListener('changed', bump);
    return () => es.close();
  }, [concierge.id]);

  // Live availability check for the selected window (anti-overbooking).
  useEffect(() => {
    if (!startDate || endMs === undefined || endMs <= startDate.getTime()) {
      setAvailability(null);
      return;
    }
    let cancelled = false;
    setCheckingAvail(true);
    api
      .getAvailability(concierge.id, startDate.toISOString(), new Date(endMs).toISOString())
      .then((a) => {
        if (!cancelled) setAvailability(a);
      })
      .catch(() => {
        if (!cancelled) setAvailability(null);
      })
      .finally(() => {
        if (!cancelled) setCheckingAvail(false);
      });
    return () => {
      cancelled = true;
    };
  }, [startDate, endMs, concierge.id, availVersion]);

  const isFull = availability !== null && availability.available <= 0;

  // Estimation client (le serveur fait foi). Mêmes paliers que le backend.
  const calculatePrice = () => {
    if (!validWindow) return 0;
    const r2 = (n: number) => Math.round(n * 100) / 100;
    if (subscription) return r2(Number(concierge.monthly_rate) * PASS_MONTHS[subscription]);
    const hours = Math.max(1, billedHours);
    const weekly = concierge.weekly_rate ? Number(concierge.weekly_rate) : 0;
    const monthly = concierge.monthly_rate ? Number(concierge.monthly_rate) : 0;

    if (hours < 24) return r2(hours * concierge.hourly_rate);
    const days = Math.ceil(hours / 24);
    if (days < 7) return r2(days * concierge.daily_rate);
    if (days < 30) return r2(weekly > 0 ? Math.ceil(days / 7) * weekly : days * concierge.daily_rate);
    if (monthly > 0) return r2(Math.ceil(days / 30) * monthly);
    if (weekly > 0) return r2(Math.ceil(days / 7) * weekly);
    return r2(days * concierge.daily_rate);
  };

  const subscribe = async (plan: Subscription) => {
    if (!user) {
      toast({
        variant: 'destructive',
        title: 'Non authentifié',
        description: 'Vous devez être connecté pour prendre un pass',
      });
      return;
    }
    setIsSubmitting(true);
    try {
      const res = await api.subscribePass({ plan_code: plan, concierge_id: concierge.id });
      if (res.client_secret && res.publishable_key) {
        // Le montant débité est celui du serveur, pas l'estimation affichée.
        setPassPayment({
          clientSecret: res.client_secret,
          publishableKey: res.publishable_key,
          amountLabel: formatMoney(res.amount),
        });
      } else {
        // Sans formulaire de carte (mode mock), « Mon pass » montre l'état réel du pass.
        navigate('/mon-pass');
      }
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Pass non souscrit',
        description: error instanceof ApiError ? error.message : 'Impossible de souscrire ce pass',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (subscription) return subscribe(subscription);

    if (!startDate || !end) {
      return;
    }

    setIsSubmitting(true);

    const { error } = await createReservation({
      concierge_id: concierge.id,
      start_date: startDate.toISOString(),
      end_date: end.toISOString(),
      total_amount: calculatePrice(),
      special_requests: specialRequests,
    });

    setIsSubmitting(false);

    if (!error) {
      // Un pass enchaîne sur le paiement ; le QR suit le règlement.
      if (formula === 'custom') onClose();
      else navigate('/payments');
    }
  };

  const totalPrice = calculatePrice();

  const formulas = [
    hasMonthly && {
      value: 'monthly' as const,
      label: 'Pass mensuel',
      detail: `${formatMoney(Number(concierge.monthly_rate))} / mois · sans engagement`,
    },
    hasMonthly && {
      value: 'yearly' as const,
      label: 'Pass annuel',
      detail: `${formatMoney(Number(concierge.monthly_rate) * PASS_MONTHS.yearly)} / an · 2 mois offerts`,
    },
    { value: 'day' as const, label: 'Pass journée', detail: `${concierge.daily_rate} € · 24 h` },
    {
      value: 'custom' as const,
      label: 'Sur mesure',
      detail: hourlyEnabled ? 'Dates libres' : 'Dates libres, 24 h minimum',
    },
  ].filter((f): f is { value: Formula; label: string; detail: string } => Boolean(f));

  // Date <-> <input type="datetime-local"> value (local time, minute precision).
  const toInputValue = (d?: Date) => {
    if (!d) return '';
    const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 16);
  };
  const fromInputValue = (v: string) => (v ? new Date(v) : undefined);

  return (
    <div
      className="fixed inset-0 bg-background/80 backdrop-blur-sm z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="concierge-detail-title"
    >
      <Card className="w-full max-w-2xl max-h-[90vh] overflow-y-auto">
        <CardHeader className="relative">
          <Button
            variant="ghost"
            size="icon"
            className="absolute right-4 top-4"
            onClick={onClose}
            aria-label="Fermer"
          >
            <X className="h-4 w-4" />
          </Button>
          <CardTitle id="concierge-detail-title" className="text-2xl">{concierge.name}</CardTitle>
          <div className="flex flex-col gap-2 mt-2">
            <div className="flex items-center text-muted-foreground">
              <MapPin className="h-4 w-4 mr-1" />
              <span className="text-sm">{concierge.address}, {concierge.city}</span>
            </div>
            {/* Une panne mettait la note à 0 et le compteur à zéro : la
                réputation réelle disparaissait sans un mot. */}
            {!reviewsError && <RatingDisplay rating={averageRating} totalReviews={totalReviews} />}
          </div>
        </CardHeader>

        <CardContent className="space-y-6">
          <Tabs defaultValue="info" className="w-full">
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="info">Informations</TabsTrigger>
              <TabsTrigger value="reviews">{reviewsError ? 'Avis' : `Avis (${totalReviews})`}</TabsTrigger>
            </TabsList>

            <TabsContent value="info" className="space-y-6 mt-4">
              {/* Galerie photos */}
              {concierge.images && concierge.images.length > 0 && (
                <div>
                  <img
                    src={assetUrl(concierge.images[0])}
                    alt={concierge.name}
                    className="w-full h-56 object-cover rounded-lg"
                  />
                  {concierge.images.length > 1 && (
                    <div className="flex gap-2 mt-2 overflow-x-auto pb-1">
                      {concierge.images.slice(1).map((url, i) => (
                        <img
                          key={i}
                          src={assetUrl(url)}
                          alt={`${concierge.name} ${i + 2}`}
                          className="h-16 w-16 object-cover rounded-md flex-shrink-0"
                        />
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Description */}
              {concierge.description && (
                <div>
                  <h3 className="font-semibold mb-2">Description</h3>
                  <p className="text-muted-foreground text-sm">{concierge.description}</p>
                </div>
              )}

          {/* Tarifs */}
          <div className="grid grid-cols-2 gap-4">
            {/* Accès à l'heure coupé : afficher un tarif horaire inutilisable induirait en erreur. */}
            {hourlyEnabled && (
              <div className="p-4 rounded-lg bg-secondary/50">
                <div className="flex items-center gap-2 mb-1">
                  <Clock className="h-4 w-4 text-bike-blue" />
                  <span className="text-sm font-medium">Tarif horaire</span>
                </div>
                <p className="text-2xl font-bold text-bike-blue">{concierge.hourly_rate}€/h</p>
              </div>
            )}
            <div className="p-4 rounded-lg bg-secondary/50">
              <div className="flex items-center gap-2 mb-1">
                <CalendarIcon className="h-4 w-4 text-bike-green" />
                <span className="text-sm font-medium">Tarif journalier</span>
              </div>
              <p className="text-2xl font-bold text-bike-green">{concierge.daily_rate}€/jour</p>
            </div>
            {concierge.weekly_rate ? (
              <div className="p-4 rounded-lg bg-secondary/50">
                <div className="flex items-center gap-2 mb-1">
                  <CalendarIcon className="h-4 w-4 text-bike-blue" />
                  <span className="text-sm font-medium">Tarif hebdomadaire</span>
                </div>
                <p className="text-2xl font-bold text-bike-blue">{concierge.weekly_rate}€/sem.</p>
              </div>
            ) : null}
            {concierge.monthly_rate ? (
              <div className="p-4 rounded-lg bg-secondary/50">
                <div className="flex items-center gap-2 mb-1">
                  <CalendarIcon className="h-4 w-4 text-bike-green" />
                  <span className="text-sm font-medium">Tarif mensuel</span>
                </div>
                <p className="text-2xl font-bold text-bike-green">{concierge.monthly_rate}€/mois</p>
              </div>
            ) : null}
          </div>

          {/* Politique d'annulation */}
          <p className="text-xs text-muted-foreground">
            Annulation gratuite jusqu'à {concierge.cancellation_cutoff_hours ?? 24} h avant le début
            {concierge.cancellation_fee_rate
              ? ` ; ensuite ${Math.round(concierge.cancellation_fee_rate * 100)}% du montant est retenu.`
              : '.'}
          </p>

          {/* Équipements */}
          {concierge.amenities && concierge.amenities.length > 0 && (
            <div>
              <h3 className="font-semibold mb-2">Équipements</h3>
              <div className="flex flex-wrap gap-2">
                {concierge.amenities.map((amenity, index) => (
                  <Badge key={index} variant="outline" className="bg-secondary/50">
                    {amenity}
                  </Badge>
                ))}
              </div>
            </div>
          )}

          {/* Capacité */}
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-bike-orange" />
            <span className="text-sm">
              Capacité: <strong>{concierge.capacity}</strong> vélos
            </span>
          </div>

          {/* Formulaire de réservation */}
          <form onSubmit={handleSubmit} className="space-y-4 pt-4 border-t">
            {passesEnabled && (
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium mb-2">Formule</legend>
                <RadioGroup
                  value={formula}
                  onValueChange={(v) => setChosen(v as Formula)}
                  className="grid gap-2 sm:grid-cols-2"
                >
                  {formulas.map((f) => (
                    <Label
                      key={f.value}
                      htmlFor={`formula-${f.value}`}
                      className={cn(
                        'flex items-start gap-3 rounded-lg border p-3 cursor-pointer font-normal',
                        formula === f.value && 'border-primary bg-primary/5',
                      )}
                    >
                      <RadioGroupItem id={`formula-${f.value}`} value={f.value} className="mt-0.5" />
                      <span>
                        <span className="block font-medium">{f.label}</span>
                        <span className="block text-xs text-muted-foreground">{f.detail}</span>
                      </span>
                    </Label>
                  ))}
                </RadioGroup>
              </fieldset>
            )}

            {subscription ? (
              <p className="text-sm text-muted-foreground">
                Votre place est réservée dès le paiement. Le pass se renouvelle automatiquement chaque{' '}
                {subscription === 'yearly' ? 'année' : 'mois'} ; vous le résiliez à tout moment depuis
                « Mon pass », sans frais, et gardez votre place jusqu'à la fin de la période payée.
              </p>
            ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="start-date">Début</Label>
                <Input
                  id="start-date"
                  type="datetime-local"
                  value={toInputValue(pickedStart)}
                  onChange={(e) => setStartDate(fromInputValue(e.target.value))}
                  required
                />
              </div>
              {formula === 'custom' ? (
                <div className="space-y-2">
                  <Label htmlFor="end-date">Fin</Label>
                  <Input
                    id="end-date"
                    type="datetime-local"
                    value={toInputValue(endDate)}
                    min={toInputValue(pickedStart)}
                    onChange={(e) => setEndDate(fromInputValue(e.target.value))}
                    required
                  />
                </div>
              ) : (
                <div className="space-y-2">
                  <p className="text-sm font-medium">Fin</p>
                  <p className="text-sm text-muted-foreground" aria-live="polite">
                    {end ? formatDateTime(end) : 'Choisissez le début du pass'}
                  </p>
                </div>
              )}
            </div>
            )}

            {!subscription && (
            <div className="space-y-2">
              <Label htmlFor="special-requests">Demandes particulières (optionnel)</Label>
              <Textarea
                id="special-requests"
                value={specialRequests}
                onChange={(e) => setSpecialRequests(e.target.value)}
                placeholder="Ex. vélo électrique, cadenas fourni…"
              />
            </div>
            )}

            {hourlyBlocked && (
              <p className="text-sm text-destructive" role="alert">
                Les réservations de moins de 24 h ne sont pas proposées : choisissez au moins une journée.
              </p>
            )}

            {validWindow && !hourlyBlocked && (
              <div className="flex items-center justify-between rounded-lg bg-secondary/50 p-4">
                <div className="flex items-center gap-2">
                  <Euro className="h-4 w-4 text-bike-blue" />
                  <span className="text-sm font-medium">
                    {subscription ? (subscription === 'yearly' ? 'Par an' : 'Par mois') : 'Total estimé'}
                  </span>
                </div>
                <span className="text-xl font-bold text-bike-blue">{totalPrice} €</span>
              </div>
            )}

            {validWindow && !hourlyBlocked && (
              <p className={cn('text-sm', isFull ? 'text-destructive' : 'text-bike-green')}>
                {checkingAvail
                  ? 'Vérification de la disponibilité…'
                  : availability === null
                    ? ''
                    : isFull
                      ? 'Complet sur ce créneau — aucune place disponible.'
                      : `${availability.available} place${availability.available > 1 ? 's' : ''} disponible${availability.available > 1 ? 's' : ''} sur ce créneau.`}
              </p>
            )}

            <Button
              type="submit"
              className="w-full"
              size="lg"
              disabled={!validWindow || hourlyBlocked || isSubmitting || checkingAvail || isFull}
            >
              {isSubmitting
                ? subscription
                  ? 'Souscription en cours...'
                  : 'Réservation en cours...'
                : isFull
                  ? 'Complet'
                  : formula === 'custom'
                    ? 'Réserver maintenant'
                    : 'Prendre ce pass'}
            </Button>
          </form>
        </TabsContent>

        <TabsContent value="reviews" className="mt-4">
          {reviewsError ? (
            <div className="text-center py-8 space-y-3">
              <p className="text-muted-foreground">{reviewsError}</p>
              <Button variant="outline" onClick={() => refetchReviews()}>
                Réessayer
              </Button>
            </div>
          ) : (
            <ReviewsList reviews={reviews} />
          )}
        </TabsContent>
      </Tabs>
    </CardContent>
      </Card>

      {passPayment && (
        <Suspense fallback={null}>
          <StripePaymentDialog
            open
            onOpenChange={(open) => {
              if (open) return;
              // Fermé sans payer : la demande reste ouverte côté serveur, « Mon pass » permet de l'annuler.
              setPassPayment(null);
              toast({
                title: 'Paiement non finalisé',
                description: 'Votre demande de pass est en attente : annulez-la depuis « Mon pass » pour recommencer.',
              });
              navigate('/mon-pass');
            }}
            clientSecret={passPayment.clientSecret}
            publishableKey={passPayment.publishableKey}
            amountLabel={passPayment.amountLabel}
            description="Réglez la première période de votre pass par carte bancaire via Stripe."
            onPaid={() => {
              // L'activation suit le webhook Stripe : « Mon pass » l'attend et l'affiche.
              toast({ title: 'Paiement accepté', description: 'Votre pass est en cours d\'activation.' });
              navigate('/mon-pass');
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
