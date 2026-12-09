import { useState, useEffect, useRef } from 'react';
import { useToast } from '@/hooks/use-toast';
import { StripePaymentDialog } from '@/components/StripePaymentDialog';
import { formatMoney } from '@/lib/money';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { DATED_PARKING_NO_WITHDRAWAL, IMMEDIATE_START_LABEL, WITHDRAWAL_RIGHT_NOTICE } from '@/lib/passWithdrawal';
import { Badge } from '@/components/ui/badge';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CalendarIcon, MapPin, Clock, Euro, Shield, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Concierge } from '@/hooks/useConcierges';
import { useConfig } from '@/hooks/useConfig';
import { api, ApiError, assetUrl } from '@/lib/api';
import { useReservations } from '@/hooks/useReservations';
import { RESERVATION_START_TOLERANCE_MINUTES } from '@/lib/reservationStatus';
import { billedHours as billedHoursOf, computeTotal, subscriptionPrice as passPeriodPrice } from '@/lib/pricing';
import { useReviews } from '@/hooks/useReviews';
import RatingDisplay from '@/components/RatingDisplay';
import ReviewsList from '@/components/ReviewsList';
import HostStatusBadge from '@/components/HostStatusBadge';
import ReportContentButton from '@/components/ReportContentButton';

interface ConciergeDetailProps {
  concierge: Concierge;
  onClose: () => void;
}

type Formula = 'monthly' | 'yearly' | 'day' | 'custom';

/**
 * Pass mensuel et annuel : abonnements Stripe (lot B3), qui démarrent au paiement et se
 * renouvellent jusqu'à résiliation. Pass journée : réservation de 24 h (palier journalier
 * de `computeTotal`). Les durées servent au contrôle de disponibilité de la 1re période.
 */
const PASS_DAYS: Record<Exclude<Formula, 'custom'>, number> = { monthly: 30, yearly: 365, day: 1 };
const DAY_MS = 86_400_000;
/** Éléments atteignables au clavier dans le modal. */
const FOCUSABLE = 'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])';

const formatDateTime = (d: Date) =>
  new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(d);

export default function ConciergeDetail({ concierge, onClose }: ConciergeDetailProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, userRole, loading: authLoading } = useAuth();
  // Lot AF (F2) : même règle que le serveur (POST /reservations : cycliste ou admin). Un hôte
  // voyait le formulaire puis un 403 ; un visiteur, « Non authentifié » sans lien de connexion.
  const canBook = !!user && (userRole === 'cyclist' || userRole === 'admin');
  const config = useConfig();
  const passesEnabled = config?.passes_enabled !== false;
  const hourlyEnabled = config?.hourly_enabled !== false;
  // Sans tarif mensuel, 30 jours seraient facturés au jour : ce ne serait pas un pass.
  const hasMonthly = Number(concierge.monthly_rate) > 0;

  const [chosen, setChosen] = useState<Formula>(hasMonthly ? 'monthly' : 'custom');
  // Lot AM : demande de démarrage immédiat du pass (jamais pré-cochée).
  const [immediateStart, setImmediateStart] = useState(false);
  const [startDate, setStartDate] = useState<Date>();
  const [endDate, setEndDate] = useState<Date>();
  const [specialRequests, setSpecialRequests] = useState('');
  const { createReservation } = useReservations({ load: false });
  const {
    reviews,
    averageRating,
    totalReviews,
    loading: reviewsLoading,
    error: reviewsError,
    refetch: refetchReviews,
  } = useReviews(concierge.id);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { toast } = useToast();
  // 1re facture d'un abonnement à régler par carte (Stripe Elements).
  const [payment, setPayment] = useState<{ clientSecret: string; publishableKey: string; amount: number } | null>(null);
  // Un abonnement démarre au paiement : sa 1re période est vérifiée à partir de maintenant.
  const [subscriptionStart] = useState(() => new Date());
  const [availability, setAvailability] = useState<{ available: number } | null>(null);
  const [checkingAvail, setCheckingAvail] = useState(false);
  const [availVersion, setAvailVersion] = useState(0);

  // Pass coupé par l'admin, ou formule absente de ce site : retour au sur-mesure.
  const formula: Formula =
    !passesEnabled || ((chosen === 'monthly' || chosen === 'yearly') && !hasMonthly) ? 'custom' : chosen;
  const isSubscription = formula === 'monthly' || formula === 'yearly';
  const start = isSubscription ? subscriptionStart : startDate;
  const end =
    formula === 'custom' ? endDate : start && new Date(start.getTime() + PASS_DAYS[formula] * DAY_MS);
  const startMs = start?.getTime();
  const endMs = end?.getTime();
  const validWindow = startMs !== undefined && endMs !== undefined && endMs > startMs;
  const billedHours = validWindow ? billedHoursOf(start!, end!) : 0;
  // Estimation client (le serveur fait foi) : barème de `lib/pricing.ts`, copie du serveur.
  const monthlyRate = Number(concierge.monthly_rate) || 0;
  const subscriptionPrice = isSubscription ? passPeriodPrice(formula, monthlyRate) : 0;
  // Même seuil que le serveur, qui refuserait ce créneau (403).
  const hourlyBlocked = validWindow && !hourlyEnabled && billedHours < 24;
  // Même règle que le serveur (POST /reservations) : pas de créneau déjà commencé, à la
  // tolérance près. Un abonnement démarre au paiement : non concerné.
  const startPast =
    !isSubscription && startMs !== undefined && startMs < Date.now() - RESERVATION_START_TOLERANCE_MINUTES * 60_000;

  // Échap ferme le modal, comme le bouton « Fermer ». Lot H : pas pendant le paiement — la
  // fenêtre de paiement (Radix) gère son propre Échap ; fermer le modal démonterait l'étape
  // de paiement en cours.
  const paying = payment !== null;
  useEffect(() => {
    if (paying) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, paying]);

  // Le focus entre dans le modal à l'ouverture et revient à son déclencheur à la fermeture.
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.focus();
    return () => opener?.focus();
  }, []);

  /** Tab et Maj+Tab tournent dans le modal : la page derrière reste hors d'atteinte. */
  const keepFocusInside = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab' || !dialogRef.current) return;
    const items = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
      (el) => !el.hasAttribute('disabled'),
    );
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === dialogRef.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };

  // Live push: refresh availability when the server signals a change (SSE).
  useEffect(() => {
    const es = new EventSource(api.availabilityStreamUrl(concierge.id));
    const bump = () => setAvailVersion((v) => v + 1);
    es.addEventListener('changed', bump);
    // Lot U : après une coupure, `EventSource` se reconnecte seul mais les changements émis
    // entre-temps sont perdus — on relit la disponibilité à la reconnexion (cf. useAvailabilities).
    let interrupted = false;
    es.onerror = () => {
      interrupted = true;
    };
    es.onopen = () => {
      if (!interrupted) return;
      interrupted = false;
      bump();
    };
    return () => es.close();
  }, [concierge.id]);

  // Live availability check for the selected window (anti-overbooking).
  useEffect(() => {
    if (startMs === undefined || endMs === undefined || endMs <= startMs) {
      setAvailability(null);
      return;
    }
    let cancelled = false;
    setCheckingAvail(true);
    api
      .getAvailability(concierge.id, new Date(startMs).toISOString(), new Date(endMs).toISOString())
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
  }, [startMs, endMs, concierge.id, availVersion]);

  const isFull = availability !== null && availability.available <= 0;

  // Estimation client (le serveur fait foi) : mêmes paliers que le serveur (`lib/pricing.ts`).
  const calculatePrice = () => {
    if (isSubscription) return subscriptionPrice;
    if (!validWindow) return 0;
    return computeTotal(start!, end!, {
      hourly: Number(concierge.hourly_rate),
      daily: Number(concierge.daily_rate),
      weekly: concierge.weekly_rate ? Number(concierge.weekly_rate) : null,
      monthly: concierge.monthly_rate ? Number(concierge.monthly_rate) : null,
    });
  };


  const subscribe = async () => {
    setIsSubmitting(true);
    try {
      const sub = await api.subscribePass(formula as 'monthly' | 'yearly', concierge.id, immediateStart);
      // Stripe : la 1re facture se règle ici ; le pass s'active au webhook invoice.paid.
      if (sub.client_secret && sub.publishable_key) {
        setPayment({ clientSecret: sub.client_secret, publishableKey: sub.publishable_key, amount: sub.amount });
      } else {
        navigate('/passes');
      }
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Pass non souscrit',
        description: error instanceof ApiError ? error.message : 'Réessayez dans un instant.',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubscription) return subscribe();

    if (!startDate || !end) {
      return;
    }
    if (startPast) return;

    setIsSubmitting(true);

    const { error } = await createReservation({
      concierge_id: concierge.id,
      start_date: startDate.toISOString(),
      end_date: end.toISOString(),
      total_amount: calculatePrice(),
      special_requests: specialRequests,
    });

    setIsSubmitting(false);

    // Lot U : toute réservation, sur mesure comprise, enchaîne sur le paiement — fermer la fiche
    // laissait le cycliste sans invitation à payer, et la réservation était annulée au bout de 30 min.
    if (!error) navigate('/payments');
  };

  const totalPrice = calculatePrice();

  const formulas = [
    hasMonthly && {
      value: 'monthly' as const,
      label: 'Pass mensuel',
      detail: `${formatMoney(monthlyRate)}/mois · sans engagement`,
    },
    hasMonthly && {
      value: 'yearly' as const,
      label: 'Pass annuel',
      detail: `${formatMoney(monthlyRate * 10)}/an · 2 mois offerts`,
    },
    { value: 'day' as const, label: 'Pass journée', detail: `${formatMoney(concierge.daily_rate)} · 24 h` },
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
      ref={dialogRef}
      tabIndex={-1}
      onKeyDown={keepFocusInside}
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
            {/* Lot AL (D3) : qualité de l'hôte et ses conséquences, avant la réservation. */}
            <HostStatusBadge status={concierge.host_status} withNote />
            <div>
              <ReportContentButton targetType="concierge" targetId={concierge.id} label="Signaler cette fiche" />
            </div>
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
                <p className="text-2xl font-bold text-bike-blue">{formatMoney(concierge.hourly_rate)}/h</p>
              </div>
            )}
            <div className="p-4 rounded-lg bg-secondary/50">
              <div className="flex items-center gap-2 mb-1">
                <CalendarIcon className="h-4 w-4 text-bike-green" />
                <span className="text-sm font-medium">Tarif journalier</span>
              </div>
              <p className="text-2xl font-bold text-bike-green">{formatMoney(concierge.daily_rate)}/jour</p>
            </div>
            {concierge.weekly_rate ? (
              <div className="p-4 rounded-lg bg-secondary/50">
                <div className="flex items-center gap-2 mb-1">
                  <CalendarIcon className="h-4 w-4 text-bike-blue" />
                  <span className="text-sm font-medium">Tarif hebdomadaire</span>
                </div>
                <p className="text-2xl font-bold text-bike-blue">{formatMoney(concierge.weekly_rate)}/sem.</p>
              </div>
            ) : null}
            {concierge.monthly_rate ? (
              <div className="p-4 rounded-lg bg-secondary/50">
                <div className="flex items-center gap-2 mb-1">
                  <CalendarIcon className="h-4 w-4 text-bike-green" />
                  <span className="text-sm font-medium">Tarif mensuel</span>
                </div>
                <p className="text-2xl font-bold text-bike-green">{formatMoney(concierge.monthly_rate)}/mois</p>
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
          {/* Dépassement : annoncé avant la réservation (CGU §7), encaissé à part après le check-out. */}
          <p className="text-xs text-muted-foreground">
            Retrait après l'heure de fin : 15 min de tolérance, puis {formatMoney(concierge.hourly_rate)} par
            heure entamée, à régler séparément.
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
          {!authLoading && !user && (
            <div className="space-y-3 pt-4 border-t">
              <p className="text-sm text-muted-foreground">
                Connectez-vous avec un compte cycliste pour réserver ce site ou souscrire un pass.
              </p>
              <Button
                className="w-full"
                size="lg"
                onClick={() => navigate('/auth', { state: { from: `${location.pathname}${location.search}` } })}
              >
                Se connecter pour réserver
              </Button>
            </div>
          )}
          {!authLoading && user && !canBook && (
            <p className="text-sm text-muted-foreground pt-4 border-t">
              La réservation est réservée aux comptes cyclistes : ce compte ne peut pas réserver ce site.
            </p>
          )}
          {canBook && (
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

            {isSubscription ? (
              <div className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  Le pass démarre dès le paiement et se renouvelle chaque {formula === 'yearly' ? 'année' : 'mois'}.
                  Vous le résiliez à tout moment depuis « Mes pass ».
                </p>
                {/* Lot AM (L221-25) : demande expresse, non pré-cochée, exigée par le serveur. */}
                <div className="flex items-start gap-2">
                  <Checkbox
                    id="immediate-start"
                    checked={immediateStart}
                    onCheckedChange={(v) => setImmediateStart(v === true)}
                    className="mt-0.5"
                  />
                  <Label htmlFor="immediate-start" className="text-sm font-normal leading-snug">
                    {IMMEDIATE_START_LABEL}
                  </Label>
                </div>
                <p className="text-xs text-muted-foreground">{WITHDRAWAL_RIGHT_NOTICE}</p>
              </div>
            ) : (
            <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="start-date">Début</Label>
                <Input
                  id="start-date"
                  type="datetime-local"
                  value={toInputValue(startDate)}
                  min={toInputValue(new Date())}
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
                    min={toInputValue(startDate)}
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

            <div className="space-y-2">
              <Label htmlFor="special-requests">Demandes particulières (optionnel)</Label>
              <Textarea
                id="special-requests"
                value={specialRequests}
                onChange={(e) => setSpecialRequests(e.target.value)}
                placeholder="Ex. vélo électrique, cadenas fourni…"
              />
            </div>
            <p className="text-xs text-muted-foreground">{DATED_PARKING_NO_WITHDRAWAL}</p>
            </>
            )}

            {startPast && (
              <p className="text-sm text-destructive" role="alert">
                Ce début est déjà passé : choisissez une heure à venir.
              </p>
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
                    {isSubscription ? (formula === 'yearly' ? 'Par an' : 'Par mois') : 'Total estimé'}
                  </span>
                </div>
                <span className="text-xl font-bold text-bike-blue">{formatMoney(totalPrice)}</span>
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
              disabled={
                !validWindow || startPast || hourlyBlocked || isSubmitting || checkingAvail || isFull || (isSubscription && !immediateStart)
              }
            >
              {isSubmitting
                ? 'Réservation en cours...'
                : isFull
                  ? 'Complet'
                  : isSubscription
                    ? 'Souscrire ce pass'
                    : formula === 'custom'
                      ? 'Réserver maintenant'
                      : 'Prendre ce pass'}
            </Button>
          </form>
          )}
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
            <>
              <ReviewsList reviews={reviews} reportable />
              {totalReviews > reviews.length && (
                <p className="mt-3 text-center text-sm text-muted-foreground">
                  Les {reviews.length} avis les plus récents sur {totalReviews}.
                </p>
              )}
            </>
          )}
        </TabsContent>
      </Tabs>
    </CardContent>
      </Card>
      {payment && (
        <StripePaymentDialog
          open
          onOpenChange={(open) => !open && setPayment(null)}
          clientSecret={payment.clientSecret}
          publishableKey={payment.publishableKey}
          amountLabel={formatMoney(payment.amount)}
          onPaid={() => {
            toast({ title: 'Paiement reçu', description: 'Votre pass s’active dans un instant.' });
            navigate('/passes');
          }}
        />
      )}
    </div>
  );
}
