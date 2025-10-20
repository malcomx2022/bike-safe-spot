import { useState, useEffect } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Loader2, Edit, MapPin, Users, DollarSign, Calendar, CheckCircle, Clock, AlertCircle, XCircle } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/hooks/use-toast';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import CapacityManager from '@/components/CapacityManager';

interface ConciergeDetail {
  id: string;
  name: string;
  address: string;
  city: string;
  postal_code: string;
  description: string | null;
  capacity: number;
  available_capacity: number;
  approval_status: string;
  hourly_rate: number;
  daily_rate: number;
  amenities: string[] | null;
  is_active: boolean;
}

interface Reservation {
  id: string;
  cyclist_id: string;
  start_date: string;
  end_date: string;
  total_amount: number;
  status: string;
  payment_status: string;
  created_at: string;
  cyclist_email?: string;
  cyclist_name?: string;
}

export default function OwnerConciergeDetail() {
  const { id } = useParams();
  const { user, userRole, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [concierge, setConcierge] = useState<ConciergeDetail | null>(null);
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (id && user) {
      fetchConciergeAndReservations();
    }
  }, [id, user]);

  const fetchConciergeAndReservations = async () => {
    try {
      // Fetch concierge
      const { data: conciergeData, error: conciergeError } = await supabase
        .from('concierge_services')
        .select('*')
        .eq('id', id)
        .eq('owner_id', user?.id)
        .single();

      if (conciergeError) throw conciergeError;
      setConcierge(conciergeData);

      // Fetch reservations
      const { data: reservationsData, error: reservationsError } = await supabase
        .from('reservations')
        .select('*')
        .eq('concierge_id', id)
        .order('created_at', { ascending: false });

      if (reservationsError) throw reservationsError;

      // Enrich with cyclist info
      const enrichedReservations = await Promise.all(
        (reservationsData || []).map(async (reservation) => {
          const { data: profile } = await supabase
            .from('profiles')
            .select('email, full_name')
            .eq('id', reservation.cyclist_id)
            .single();

          return {
            ...reservation,
            cyclist_email: profile?.email || '',
            cyclist_name: profile?.full_name || 'Cycliste',
          };
        })
      );

      setReservations(enrichedReservations);
    } catch (error: any) {
      toast({
        variant: "destructive",
        title: "Erreur",
        description: "Impossible de charger les données",
      });
      navigate('/owner/concierges');
    } finally {
      setLoading(false);
    }
  };

  if (authLoading || loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }

  if (!user || userRole !== 'owner' || !concierge) {
    return <Navigate to="/owner/concierges" replace />;
  }

  const activeReservations = reservations.filter(r => r.status === 'confirmed' || r.status === 'pending');
  const pastReservations = reservations.filter(r => r.status === 'completed' || r.status === 'cancelled');

  const getStatusBadge = (status: string) => {
    const config = {
      pending: { variant: 'default' as const, label: 'En attente' },
      confirmed: { variant: 'default' as const, label: 'Confirmée' },
      completed: { variant: 'default' as const, label: 'Terminée' },
      cancelled: { variant: 'destructive' as const, label: 'Annulée' },
    };
    
    const { variant, label } = config[status as keyof typeof config] || config.pending;
    return <Badge variant={variant}>{label}</Badge>;
  };

  const getApprovalBadge = (status: string) => {
    switch (status) {
      case 'pending':
        return <Badge variant="secondary" className="flex items-center gap-1"><Clock className="w-3 h-3" />En attente</Badge>;
      case 'approved':
        return <Badge variant="default" className="flex items-center gap-1"><CheckCircle className="w-3 h-3" />Approuvée</Badge>;
      case 'rejected':
        return <Badge variant="destructive" className="flex items-center gap-1"><XCircle className="w-3 h-3" />Rejetée</Badge>;
      default:
        return null;
    }
  };

  const ReservationCard = ({ reservation }: { reservation: Reservation }) => (
    <div className="border rounded-lg p-4">
      <div className="flex justify-between items-start mb-3">
        <div>
          <p className="font-semibold">{reservation.cyclist_name}</p>
          <p className="text-sm text-muted-foreground">{reservation.cyclist_email}</p>
        </div>
        {getStatusBadge(reservation.status)}
      </div>
      
      <div className="grid grid-cols-2 gap-3 text-sm mb-3">
        <div>
          <p className="text-muted-foreground">Début</p>
          <p className="font-medium">{format(new Date(reservation.start_date), 'dd MMM yyyy', { locale: fr })}</p>
        </div>
        <div>
          <p className="text-muted-foreground">Fin</p>
          <p className="font-medium">{format(new Date(reservation.end_date), 'dd MMM yyyy', { locale: fr })}</p>
        </div>
      </div>

      <div className="flex justify-between items-center pt-3 border-t">
        <span className="text-sm text-muted-foreground">Montant</span>
        <span className="font-semibold text-lg">{Number(reservation.total_amount).toFixed(2)} €</span>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="owner" />
      <div className="container mx-auto px-4 py-8">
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
                    <CardTitle className="text-3xl mb-2">{concierge.name}</CardTitle>
                    <CardDescription className="flex items-center gap-1">
                      <MapPin className="w-4 h-4" />
                      {concierge.address}, {concierge.postal_code} {concierge.city}
                    </CardDescription>
                  </div>
                  <div className="flex gap-2 flex-col items-end">
                    {getApprovalBadge(concierge.approval_status)}
                    <Badge variant={concierge.is_active ? "default" : "secondary"}>
                      {concierge.is_active ? "Active" : "Inactive"}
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
                    <DollarSign className="w-6 h-6 mx-auto mb-2 text-muted-foreground" />
                    <p className="text-2xl font-bold">{concierge.hourly_rate}€</p>
                    <p className="text-sm text-muted-foreground">Par heure</p>
                  </div>
                  <div className="text-center p-4 bg-accent rounded-lg">
                    <DollarSign className="w-6 h-6 mx-auto mb-2 text-muted-foreground" />
                    <p className="text-2xl font-bold">{concierge.daily_rate}€</p>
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
                <Tabs defaultValue="active">
                  <TabsList className="grid w-full grid-cols-2">
                    <TabsTrigger value="active" className="flex items-center gap-2">
                      <Clock className="w-4 h-4" />
                      En cours ({activeReservations.length})
                    </TabsTrigger>
                    <TabsTrigger value="past" className="flex items-center gap-2">
                      <CheckCircle className="w-4 h-4" />
                      Historique ({pastReservations.length})
                    </TabsTrigger>
                  </TabsList>

                  <TabsContent value="active" className="space-y-3 mt-4">
                    {activeReservations.length === 0 ? (
                      <p className="text-center text-muted-foreground py-8">
                        Aucune réservation en cours
                      </p>
                    ) : (
                      activeReservations.map(reservation => (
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
                      pastReservations.map(reservation => (
                        <ReservationCard key={reservation.id} reservation={reservation} />
                      ))
                    )}
                  </TabsContent>
                </Tabs>
              </CardContent>
            </Card>
          </div>

          <div className="space-y-6">
            {concierge.approval_status === 'approved' && (
              <CapacityManager
                conciergeId={concierge.id}
                currentCapacity={concierge.capacity}
                availableCapacity={concierge.available_capacity}
                onUpdate={fetchConciergeAndReservations}
              />
            )}

            <Card>
              <CardHeader>
                <CardTitle>Statistiques</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <p className="text-sm text-muted-foreground">Total réservations</p>
                  <p className="text-3xl font-bold">{reservations.length}</p>
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">Réservations actives</p>
                  <p className="text-3xl font-bold">{activeReservations.length}</p>
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">Taux d'occupation</p>
                  <p className="text-3xl font-bold">
                    {concierge.capacity > 0 
                      ? Math.round((activeReservations.length / concierge.capacity) * 100)
                      : 0}%
                  </p>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}
