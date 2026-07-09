import { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { format, differenceInHours, differenceInDays } from 'date-fns';
import { fr } from 'date-fns/locale';
import { CalendarIcon, MapPin, Clock, Euro, Shield, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Concierge } from '@/hooks/useConcierges';
import { api } from '@/lib/api';
import { useReservations } from '@/hooks/useReservations';
import { useReviews } from '@/hooks/useReviews';
import RatingDisplay from '@/components/RatingDisplay';
import ReviewsList from '@/components/ReviewsList';

interface ConciergeDetailProps {
  concierge: Concierge;
  onClose: () => void;
}

export default function ConciergeDetail({ concierge, onClose }: ConciergeDetailProps) {
  const [startDate, setStartDate] = useState<Date>();
  const [endDate, setEndDate] = useState<Date>();
  const [specialRequests, setSpecialRequests] = useState('');
  const { createReservation } = useReservations();
  const { reviews, averageRating, totalReviews, loading: reviewsLoading } = useReviews(concierge.id);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [availability, setAvailability] = useState<{ available: number } | null>(null);
  const [checkingAvail, setCheckingAvail] = useState(false);
  const [availVersion, setAvailVersion] = useState(0);

  // Live push: refresh availability when the server signals a change (SSE).
  useEffect(() => {
    const es = new EventSource(api.availabilityStreamUrl(concierge.id));
    const bump = () => setAvailVersion((v) => v + 1);
    es.addEventListener('changed', bump);
    return () => es.close();
  }, [concierge.id]);

  // Live availability check for the selected window (anti-overbooking).
  useEffect(() => {
    if (!startDate || !endDate || endDate <= startDate) {
      setAvailability(null);
      return;
    }
    let cancelled = false;
    setCheckingAvail(true);
    api
      .getAvailability(concierge.id, startDate.toISOString(), endDate.toISOString())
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
  }, [startDate, endDate, concierge.id, availVersion]);

  const isFull = availability !== null && availability.available <= 0;

  const calculatePrice = () => {
    if (!startDate || !endDate) return 0;
    
    const hours = differenceInHours(endDate, startDate);
    const days = differenceInDays(endDate, startDate);
    
    // Si plus de 24h, utiliser le tarif journalier
    if (hours >= 24) {
      return days * concierge.daily_rate;
    }
    
    return hours * concierge.hourly_rate;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!startDate || !endDate) {
      return;
    }

    setIsSubmitting(true);
    
    const { error } = await createReservation({
      concierge_id: concierge.id,
      start_date: startDate.toISOString(),
      end_date: endDate.toISOString(),
      total_amount: calculatePrice(),
      special_requests: specialRequests,
    });

    setIsSubmitting(false);
    
    if (!error) {
      onClose();
    }
  };

  const totalPrice = calculatePrice();

  // Date <-> <input type="datetime-local"> value (local time, minute precision).
  const toInputValue = (d?: Date) => {
    if (!d) return '';
    const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 16);
  };
  const fromInputValue = (v: string) => (v ? new Date(v) : undefined);

  return (
    <div className="fixed inset-0 bg-background/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <Card className="w-full max-w-2xl max-h-[90vh] overflow-y-auto">
        <CardHeader className="relative">
          <Button
            variant="ghost"
            size="icon"
            className="absolute right-4 top-4"
            onClick={onClose}
          >
            <X className="h-4 w-4" />
          </Button>
          <CardTitle className="text-2xl">{concierge.name}</CardTitle>
          <div className="flex flex-col gap-2 mt-2">
            <div className="flex items-center text-muted-foreground">
              <MapPin className="h-4 w-4 mr-1" />
              <span className="text-sm">{concierge.address}, {concierge.city}</span>
            </div>
            <RatingDisplay rating={averageRating} totalReviews={totalReviews} />
          </div>
        </CardHeader>

        <CardContent className="space-y-6">
          <Tabs defaultValue="info" className="w-full">
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="info">Informations</TabsTrigger>
              <TabsTrigger value="reviews">Avis ({totalReviews})</TabsTrigger>
            </TabsList>

            <TabsContent value="info" className="space-y-6 mt-4">
              {/* Description */}
              {concierge.description && (
                <div>
                  <h3 className="font-semibold mb-2">Description</h3>
                  <p className="text-muted-foreground text-sm">{concierge.description}</p>
                </div>
              )}

          {/* Tarifs */}
          <div className="grid grid-cols-2 gap-4">
            <div className="p-4 rounded-lg bg-secondary/50">
              <div className="flex items-center gap-2 mb-1">
                <Clock className="h-4 w-4 text-bike-blue" />
                <span className="text-sm font-medium">Tarif horaire</span>
              </div>
              <p className="text-2xl font-bold text-bike-blue">{concierge.hourly_rate}€/h</p>
            </div>
            <div className="p-4 rounded-lg bg-secondary/50">
              <div className="flex items-center gap-2 mb-1">
                <Calendar className="h-4 w-4 text-bike-green" />
                <span className="text-sm font-medium">Tarif journalier</span>
              </div>
              <p className="text-2xl font-bold text-bike-green">{concierge.daily_rate}€/jour</p>
            </div>
          </div>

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
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="start-date">Début</Label>
                <Input
                  id="start-date"
                  type="datetime-local"
                  value={toInputValue(startDate)}
                  onChange={(e) => setStartDate(fromInputValue(e.target.value))}
                  required
                />
              </div>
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

            {startDate && endDate && endDate > startDate && (
              <div className="flex items-center justify-between rounded-lg bg-secondary/50 p-4">
                <div className="flex items-center gap-2">
                  <Euro className="h-4 w-4 text-bike-blue" />
                  <span className="text-sm font-medium">Total estimé</span>
                </div>
                <span className="text-xl font-bold text-bike-blue">{totalPrice} €</span>
              </div>
            )}

            {startDate && endDate && endDate > startDate && (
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
              disabled={!startDate || !endDate || endDate <= startDate || isSubmitting || checkingAvail || isFull}
            >
              {isSubmitting ? 'Réservation en cours...' : isFull ? 'Complet' : 'Réserver maintenant'}
            </Button>
          </form>
        </TabsContent>

        <TabsContent value="reviews" className="mt-4">
          <ReviewsList reviews={reviews} />
        </TabsContent>
      </Tabs>
    </CardContent>
      </Card>
    </div>
  );
}
