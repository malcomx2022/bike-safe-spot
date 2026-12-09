import { useState, useEffect } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Loader2, Edit, MapPin, Users, Euro, CheckCircle, Clock, AlertTriangle, RotateCcw, LogIn } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import CapacityManager from '@/components/CapacityManager';
import CapacityBlocks from '@/components/CapacityBlocks';
import { formatMoney } from '@/lib/money';
import { paidAmountLabel } from '@/lib/paidAmount';
import { reservationStatusClass, reservationStatusLabel } from '@/lib/reservationStatus';
import {
  CONCIERGE_STATE_HINTS,
  conciergeState,
  conciergeStateClass,
  conciergeStateLabel,
} from '@/lib/conciergeStatus';
import type { ConciergeDTO, ReservationCountsDTO, ReservationDTO } from '@/lib/apiTypes';

const ACTIVE_STATUSES = ['pending', 'confirmed', 'in_progress'] as const;
const PAST_STATUSES = ['completed', 'cancelled'] as const;

/** Occupation à l'instant présent, telle que la calcule le serveur. */
interface Occupancy {
  capacity: number;
  booked: number;
  blocked: number;
  available: number;
}

export default function OwnerConciergeDetail() {
  const { id } = useParams();
  const { user, userRole, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [concierge, setConcierge] = useState<ConciergeDTO | null>(null);
  // Lot H : la liste du serveur est plafonnée ; les totaux viennent de `/reservations/counts`,
  // et les réservations actives sont chargées à part pour ne jamais être évincées par l'historique.
  const [activeReservations, setActiveReservations] = useState<ReservationDTO[]>([]);
  const [pastList, setPastList] = useState<ReservationDTO[]>([]);
  const [counts, setCounts] = useState<ReservationCountsDTO | null>(null);
  const [occupancy, setOccupancy] = useState<Occupancy | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [resubmitting, setResubmitting] = useState(false);

  // Dépendre de l'identifiant, pas de l'objet `user` : une nouvelle référence à
  // chaque rendu relancerait le chargement en boucle.
  const userId = user?.id;
  useEffect(() => {
    if (id && userId) {
      fetchConciergeAndReservations();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, userId]);

  const fetchConciergeAndReservations = async () => {
    setError(null);
    try {
      // Le filtre par conciergerie est appliqué par le serveur : la page n'a pas
      // à charger toutes les réservations du propriétaire pour en garder une part.
      const [conciergeData, active, past, countsData] = await Promise.all([
        api.getConcierge(id!),
        api.listReservations({ scope: 'owner', conciergeId: id!, status: ACTIVE_STATUSES.join(',') }),
        api.listReservations({ scope: 'owner', conciergeId: id!, status: PAST_STATUSES.join(',') }),
        api.reservationCounts({ scope: 'owner', conciergeId: id! }),
      ]);
      setConcierge(conciergeData);
      setActiveReservations(active ?? []);
      setPastList(past ?? []);
      setCounts(countsData);
      // Occupation réelle, calculée serveur sur l'instant présent.
      try {
        const now = new Date();
        setOccupancy(
          await api.getAvailability(
            id!,
            now.toISOString(),
            new Date(now.getTime() + 60_000).toISOString(),
          ),
        );
      } catch {
        setOccupancy(null);
      }
    } catch (err) {
      // Une coupure passagère ne doit pas éjecter le propriétaire de la page.
      setError(
        err instanceof ApiError ? err.message : 'Impossible de charger cette conciergerie.',
      );
    } finally {
      setLoading(false);
    }
  };

  const resubmit = async () => {
    if (!concierge) return;
    setResubmitting(true);
    try {
      await api.resubmitConcierge(concierge.id);
      toast({
        title: 'Conciergerie soumise à nouveau',
        description: 'Notre équipe va la réexaminer.',
      });
      await fetchConciergeAndReservations();
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Erreur',
        description: err instanceof ApiError ? err.message : 'Impossible de soumettre à nouveau',
      });
    } finally {
      setResubmitting(false);
    }
  };

  if (authLoading || loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }

  if (!user || userRole !== 'owner') {
    return <Navigate to="/owner/concierges" replace />;
  }

  if (error || !concierge) {
    return (
      <div className="min-h-screen bg-background">
        <Navigation userType="owner" />
        <main id="contenu" className="container mx-auto px-4 py-8 max-w-xl">
          <Card>
            <CardContent className="flex flex-col items-center justify-center py-12 text-center">
              <AlertTriangle className="h-10 w-10 text-muted-foreground mb-4" />
              <p className="text-muted-foreground mb-6">
                {error ?? 'Conciergerie introuvable.'}
              </p>
              <div className="flex gap-2">
                <Button onClick={fetchConciergeAndReservations}>Réessayer</Button>
                <Button variant="outline" onClick={() => navigate('/owner/concierges')}>
                  Retour à mes conciergeries
                </Button>
              </div>
            </CardContent>
          </Card>
        </main>
      </div>
    );
  }

  // `in_progress` — un vélo effectivement déposé — n'apparaissait dans aucun
  // onglet : ni « actives » (confirmed/pending), ni « historique ».
  const upcomingReservations = activeReservations.filter(
    (r) => r.status === 'confirmed' || r.status === 'pending',
  );
  const ongoingReservations = activeReservations.filter((r) => r.status === 'in_progress');
  const pastReservations = pastList;
  const countOf = (statuses: readonly string[], fallback: number) =>
    counts ? statuses.reduce((sum, st) => sum + (counts.by_status[st] ?? 0), 0) : fallback;
  const upcomingCount = countOf(['pending', 'confirmed'], upcomingReservations.length);
  const ongoingCount = countOf(['in_progress'], ongoingReservations.length);
  const pastCount = countOf(PAST_STATUSES, pastReservations.length);
  const totalCount = counts?.total ?? activeReservations.length + pastReservations.length;

  const getStatusBadge = (status: string) => (
    <Badge variant="outline" className={reservationStatusClass(status)}>
      {reservationStatusLabel(status)}
    </Badge>
  );

  const ReservationCard = ({ reservation }: { reservation: ReservationDTO }) => (
    <div className="border rounded-lg p-4">
      <div className="flex justify-between items-start gap-3 mb-3">
        <div>
          <p className="font-semibold">{reservation.profiles?.full_name ?? 'Cycliste'}</p>
          <p className="text-sm text-muted-foreground">{reservation.profiles?.email ?? ''}</p>
        </div>
        {getStatusBadge(reservation.status)}
      </div>

      {/* Heures incluses : le service est facturé à l'heure. */}
      <div className="grid grid-cols-2 gap-3 text-sm mb-3">
        <div>
          <p className="text-muted-foreground">Début</p>
          <p className="font-medium">
            {format(new Date(reservation.start_date), "d MMM yyyy 'à' HH:mm", { locale: fr })}
          </p>
        </div>
        <div>
          <p className="text-muted-foreground">Fin</p>
          <p className="font-medium">
            {format(new Date(reservation.end_date), "d MMM yyyy 'à' HH:mm", { locale: fr })}
          </p>
        </div>
      </div>

      <div className="flex justify-between items-center pt-3 border-t">
        <span className="text-sm text-muted-foreground">Montant</span>
        <span className="font-semibold text-lg">{paidAmountLabel(reservation)}</span>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="owner" />
      <main id="contenu" className="container mx-auto px-4 py-8">
        <Button
          variant="ghost"
          onClick={() => navigate('/owner/concierges')}
          className="mb-6"
        >
          ← Retour à mes conciergeries
        </Button>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            <Card>
              <CardHeader>
                <div className="flex justify-between items-start">
                  <div>
                    <CardTitle as="h1" className="text-3xl mb-2">{concierge.name}</CardTitle>
                    <CardDescription className="flex items-center gap-1">
                      <MapPin className="w-4 h-4" />
                      {concierge.address}, {concierge.postal_code} {concierge.city}
                    </CardDescription>
                  </div>
                  <div className="flex gap-2 flex-col items-end">
                    <Badge variant="outline" className={conciergeStateClass(concierge)}>
                      {conciergeStateLabel(concierge)}
                    </Badge>
                    <Button
                      size="sm"
                      onClick={() => navigate(`/owner/concierge/${id}/edit`)}
                    >
                      <Edit className="w-3 h-3 mr-1" />
                      Modifier
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-6">
                <p className="text-sm text-muted-foreground">
                  {CONCIERGE_STATE_HINTS[conciergeState(concierge)]}
                </p>

                {conciergeState(concierge) === 'rejected' && (
                  <div className="rounded-md border border-destructive/20 bg-destructive/10 p-4 space-y-3">
                    <p className="font-medium text-destructive">Motif du refus</p>
                    <p className="text-sm text-muted-foreground">
                      {concierge.rejection_reason || 'Aucun motif précisé.'}
                    </p>
                    <Button variant="outline" size="sm" disabled={resubmitting} onClick={resubmit}>
                      <RotateCcw className="w-3 h-3 mr-1" />
                      {resubmitting ? 'Envoi…' : 'Soumettre à nouveau'}
                    </Button>
                  </div>
                )}

                {concierge.description && (
                  <div>
                    <h3 className="font-semibold mb-2">Description</h3>
                    <p className="text-muted-foreground">{concierge.description}</p>
                  </div>
                )}

                <div className="grid grid-cols-3 gap-4">
                  <div className="text-center p-4 bg-accent rounded-lg">
                    <Users className="w-6 h-6 mx-auto mb-2 text-muted-foreground" />
                    <p className="text-2xl font-bold">{concierge.capacity}</p>
                    <p className="text-sm text-muted-foreground">Capacité</p>
                  </div>
                  <div className="text-center p-4 bg-accent rounded-lg">
                    <Euro className="w-6 h-6 mx-auto mb-2 text-muted-foreground" />
                    <p className="text-2xl font-bold">{formatMoney(concierge.hourly_rate)}</p>
                    <p className="text-sm text-muted-foreground">Par heure</p>
                  </div>
                  <div className="text-center p-4 bg-accent rounded-lg">
                    <Euro className="w-6 h-6 mx-auto mb-2 text-muted-foreground" />
                    <p className="text-2xl font-bold">{formatMoney(concierge.daily_rate)}</p>
                    <p className="text-sm text-muted-foreground">Par jour</p>
                  </div>
                </div>

                {concierge.amenities && concierge.amenities.length > 0 && (
                  <div>
                    <h3 className="font-semibold mb-3">Équipements</h3>
                    <div className="flex flex-wrap gap-2">
                      {concierge.amenities.map((amenity, index) => (
                        <Badge key={index} variant="outline">
                          {amenity}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Réservations</CardTitle>
              </CardHeader>
              <CardContent>
                <Tabs defaultValue="upcoming">
                  <TabsList className="grid w-full grid-cols-3">
                    <TabsTrigger value="upcoming" className="flex items-center gap-2">
                      <Clock className="w-4 h-4" />
                      À venir ({upcomingCount})
                    </TabsTrigger>
                    <TabsTrigger value="ongoing" className="flex items-center gap-2">
                      <LogIn className="w-4 h-4" />
                      En cours ({ongoingCount})
                    </TabsTrigger>
                    <TabsTrigger value="past" className="flex items-center gap-2">
                      <CheckCircle className="w-4 h-4" />
                      Historique ({pastCount})
                    </TabsTrigger>
                  </TabsList>

                  <TabsContent value="upcoming" className="space-y-3 mt-4">
                    {upcomingReservations.length === 0 ? (
                      <p className="text-center text-muted-foreground py-8">
                        Aucune réservation à venir
                      </p>
                    ) : (
                      upcomingReservations.map((reservation) => (
                        <ReservationCard key={reservation.id} reservation={reservation} />
                      ))
                    )}
                  </TabsContent>

                  <TabsContent value="ongoing" className="space-y-3 mt-4">
                    {ongoingReservations.length === 0 ? (
                      <p className="text-center text-muted-foreground py-8">
                        Aucun vélo actuellement déposé
                      </p>
                    ) : (
                      ongoingReservations.map((reservation) => (
                        <ReservationCard key={reservation.id} reservation={reservation} />
                      ))
                    )}
                  </TabsContent>

                  <TabsContent value="past" className="space-y-3 mt-4">
                    {pastReservations.length === 0 ? (
                      <p className="text-center text-muted-foreground py-8">
                        Aucun historique
                      </p>
                    ) : (
                      <>
                        {pastCount > pastReservations.length && (
                          <p className="text-sm text-muted-foreground" role="note">
                            Les {pastReservations.length} réservations les plus récentes sur {pastCount}.
                          </p>
                        )}
                        {pastReservations.map((reservation) => (
                          <ReservationCard key={reservation.id} reservation={reservation} />
                        ))}
                      </>
                    )}
                  </TabsContent>
                </Tabs>
              </CardContent>
            </Card>
          </div>

          <div className="space-y-6">
            {concierge.approval_status === 'approved' && (
              <>
                <CapacityManager
                  conciergeId={concierge.id}
                  currentCapacity={concierge.capacity}
                  availableCapacity={concierge.available_capacity}
                  onUpdate={fetchConciergeAndReservations}
                />
                <CapacityBlocks conciergeId={concierge.id} capacity={concierge.capacity} />
              </>
            )}

            <Card>
              <CardHeader>
                <CardTitle>Statistiques</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <p className="text-sm text-muted-foreground">Total réservations</p>
                  <p className="text-3xl font-bold">{totalCount}</p>
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">Réservations à venir</p>
                  <p className="text-3xl font-bold">{upcomingCount}</p>
                </div>
                <div>
                  {/* Occupation à l'instant présent, calculée par le serveur. Le
                      calcul précédent divisait un cumul de réservations, toutes
                      dates confondues, par la capacité : il dépassait 100 %. */}
                  <p className="text-sm text-muted-foreground">Occupation maintenant</p>
                  {occupancy && occupancy.capacity > 0 ? (
                    <>
                      <p className="text-3xl font-bold">
                        {Math.round(
                          ((occupancy.capacity - occupancy.available) / occupancy.capacity) * 100,
                        )}
                        %
                      </p>
                      <p className="text-xs text-muted-foreground mt-1">
                        {occupancy.booked} réservée{occupancy.booked > 1 ? 's' : ''}
                        {occupancy.blocked > 0 ? `, ${occupancy.blocked} bloquée${occupancy.blocked > 1 ? 's' : ''}` : ''} sur{' '}
                        {occupancy.capacity} place{occupancy.capacity > 1 ? 's' : ''}
                      </p>
                    </>
                  ) : (
                    <p className="text-sm text-muted-foreground">Indisponible</p>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      </main>
    </div>
  );
}
