import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { format, differenceInHours, differenceInDays } from 'date-fns';
import { fr } from 'date-fns/locale';
import { CalendarIcon, MapPin, Clock, Euro, Shield, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Concierge } from '@/hooks/useConcierges';
import { useReservations } from '@/hooks/useReservations';

interface ConciergeDetailProps {
  concierge: Concierge;
  onClose: () => void;
}

export default function ConciergeDetail({ concierge, onClose }: ConciergeDetailProps) {
  const [startDate, setStartDate] = useState<Date>();
  const [endDate, setEndDate] = useState<Date>();
  const [specialRequests, setSpecialRequests] = useState('');
  const { createReservation } = useReservations();
  const [isSubmitting, setIsSubmitting] = useState(false);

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
          <div className="flex items-center text-muted-foreground mt-2">
            <MapPin className="h-4 w-4 mr-1" />
            <span className="text-sm">{concierge.address}, {concierge.city}</span>
          </div>
        </CardHeader>

        <CardContent className="space-y-6">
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
            <h3 className="font-semibold text-lg">Réserver cet emplacement</h3>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Date de début</Label>
                <Popover>
                  <PopoverTrigger asChild>
                    <Button
                      variant="outline"
                      className={cn(
                        "w-full justify-start text-left font-normal",
                        !startDate && "text-muted-foreground"
                      )}
                    >
                      <CalendarIcon className="mr-2 h-4 w-4" />
                      {startDate ? format(startDate, "PPP", { locale: fr }) : "Sélectionner"}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0">
                    <Calendar
                      mode="single"
                      selected={startDate}
                      onSelect={setStartDate}
                      locale={fr}
                      disabled={(date) => date < new Date()}
                    />
                  </PopoverContent>
                </Popover>
              </div>

              <div className="space-y-2">
                <Label>Date de fin</Label>
                <Popover>
                  <PopoverTrigger asChild>
                    <Button
                      variant="outline"
                      className={cn(
                        "w-full justify-start text-left font-normal",
                        !endDate && "text-muted-foreground"
                      )}
                    >
                      <CalendarIcon className="mr-2 h-4 w-4" />
                      {endDate ? format(endDate, "PPP", { locale: fr }) : "Sélectionner"}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0">
                    <Calendar
                      mode="single"
                      selected={endDate}
                      onSelect={setEndDate}
                      locale={fr}
                      disabled={(date) => !startDate || date < startDate}
                    />
                  </PopoverContent>
                </Popover>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="requests">Demandes particulières (optionnel)</Label>
              <Textarea
                id="requests"
                placeholder="Ex: Besoin d'un emplacement en rez-de-chaussée..."
                value={specialRequests}
                onChange={(e) => setSpecialRequests(e.target.value)}
                rows={3}
              />
            </div>

            {/* Prix total */}
            {startDate && endDate && (
              <div className="p-4 rounded-lg bg-bike-green/10 border-2 border-bike-green">
                <div className="flex items-center justify-between">
                  <span className="text-lg font-semibold">Prix total</span>
                  <div className="flex items-center gap-2">
                    <Euro className="h-5 w-5 text-bike-green" />
                    <span className="text-3xl font-bold text-bike-green">{totalPrice}€</span>
                  </div>
                </div>
                <p className="text-sm text-muted-foreground mt-2">
                  {differenceInHours(endDate, startDate) >= 24
                    ? `${differenceInDays(endDate, startDate)} jour(s)`
                    : `${differenceInHours(endDate, startDate)} heure(s)`}
                </p>
              </div>
            )}

            <Button
              type="submit"
              className="w-full"
              size="lg"
              disabled={!startDate || !endDate || isSubmitting}
            >
              {isSubmitting ? "Réservation en cours..." : "Réserver maintenant"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
