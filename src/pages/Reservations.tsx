import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { useReservations } from '@/hooks/useReservations';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import { Calendar, MapPin, Euro, Clock, AlertCircle, QrCode, Star, AlertTriangle } from 'lucide-react';
import { api } from '@/lib/api';

export default function Reservations() {
  const { user, loading: authLoading, userRole } = useAuth();
  const { reservations, loading, cancelReservation } = useReservations();
  const navigate = useNavigate();
  const [reviewedReservations, setReviewedReservations] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!authLoading && !user) {
      navigate('/auth');
    }
  }, [user, authLoading, navigate]);

  useEffect(() => {
    if (user && reservations.length > 0) {
      checkExistingReviews();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reservations, user]);

  const checkExistingReviews = async () => {
    const completedReservations = reservations.filter(r => r.status === 'completed');
    if (completedReservations.length === 0) return;

    const results = await Promise.all(
      completedReservations.map(async (r) => {
        try {
          const { canReview } = await api.canReview(r.id);
          // A completed reservation that can no longer be reviewed already has a review.
          return canReview ? null : r.id;
        } catch {
          return null;
        }
      })
    );

    setReviewedReservations(new Set(results.filter((id): id is string => id !== null)));
  };

  if (authLoading || loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-center">
          <div className="w-16 h-16 border-4 border-primary border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-muted-foreground">Chargement...</p>
        </div>
      </div>
    );
  }

  if (!user) return null;

  const userType = userRole === 'admin' ? 'admin' : userRole === 'owner' ? 'owner' : 'user';

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'pending':
        return <Badge variant="outline" className="bg-yellow-500/10 text-yellow-700 border-yellow-500/20">En attente</Badge>;
      case 'confirmed':
        return <Badge variant="outline" className="bg-bike-green/10 text-bike-green border-bike-green/20">Confirmée</Badge>;
      case 'cancelled':
        return <Badge variant="outline" className="bg-destructive/10 text-destructive border-destructive/20">Annulée</Badge>;
      case 'completed':
        return <Badge variant="outline" className="bg-bike-blue/10 text-bike-blue border-bike-blue/20">Terminée</Badge>;
      default:
        return <Badge variant="outline">{status}</Badge>;
    }
  };

  const getPaymentBadge = (status: string) => {
    switch (status) {
      case 'pending':
        return <Badge variant="outline" className="bg-yellow-500/10 text-yellow-700 border-yellow-500/20">En attente</Badge>;
      case 'paid':
        return <Badge variant="outline" className="bg-bike-green/10 text-bike-green border-bike-green/20">Payé</Badge>;
      case 'failed':
        return <Badge variant="outline" className="bg-destructive/10 text-destructive border-destructive/20">Échoué</Badge>;
      default:
        return <Badge variant="outline">{status}</Badge>;
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType={userType} />
      
      <main className="container mx-auto px-4 py-8">
        <div className="mb-8">
          <h1 className="text-4xl font-bold mb-2">Mes réservations</h1>
          <p className="text-muted-foreground">Gérez toutes vos réservations de conciergeries vélo</p>
        </div>

        {reservations.length === 0 ? (
          <Card>
            <CardContent className="flex flex-col items-center justify-center py-12">
              <AlertCircle className="h-12 w-12 text-muted-foreground mb-4" />
              <h3 className="text-xl font-semibold mb-2">Aucune réservation</h3>
              <p className="text-muted-foreground mb-6 text-center">
                Vous n'avez pas encore de réservation. Explorez nos conciergeries pour en créer une.
              </p>
              <Button onClick={() => navigate('/')}>
                Voir les conciergeries
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-6">
            {reservations.map((reservation) => (
              <Card key={reservation.id}>
                <CardHeader>
                  <div className="flex items-start justify-between">
                    <div>
                      <CardTitle className="mb-2">Réservation #{reservation.id.slice(0, 8)}</CardTitle>
                      <div className="flex gap-2">
                        {getStatusBadge(reservation.status)}
                        {getPaymentBadge(reservation.payment_status)}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="flex items-center gap-2 text-2xl font-bold text-bike-green">
                        <Euro className="h-6 w-6" />
                        {reservation.total_amount}€
                      </div>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid md:grid-cols-2 gap-4">
                    <div className="flex items-start gap-3">
                      <Calendar className="h-5 w-5 text-bike-blue mt-0.5" />
                      <div>
                        <p className="text-sm text-muted-foreground">Période</p>
                        <p className="font-semibold">
                          {format(new Date(reservation.start_date), 'PPP', { locale: fr })}
                        </p>
                        <p className="text-sm">
                          au {format(new Date(reservation.end_date), 'PPP', { locale: fr })}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-start gap-3">
                      <Clock className="h-5 w-5 text-bike-blue mt-0.5" />
                      <div>
                        <p className="text-sm text-muted-foreground">Créée le</p>
                        <p className="font-semibold">
                          {format(new Date(reservation.created_at), 'PPP', { locale: fr })}
                        </p>
                      </div>
                    </div>
                  </div>

                  {reservation.special_requests && (
                    <div className="p-3 bg-secondary/50 rounded-lg">
                      <p className="text-sm text-muted-foreground mb-1">Demandes particulières</p>
                      <p className="text-sm">{reservation.special_requests}</p>
                    </div>
                  )}

                  {reservation.status === 'pending' && (
                    <div className="flex gap-2 pt-2">
                      <Button
                        variant="outline"
                        onClick={() => navigate(`/reservation/${reservation.id}/qr`)}
                        className="flex items-center gap-2"
                      >
                        <QrCode className="w-4 h-4" />
                        Voir QR Code
                      </Button>
                      <Button
                        variant="destructive"
                        onClick={() => cancelReservation(reservation.id)}
                      >
                        Annuler la réservation
                      </Button>
                    </div>
                  )}
                  {reservation.status === 'confirmed' && (
                    <div className="flex gap-2 pt-2">
                      <Button
                        variant="outline"
                        onClick={() => navigate(`/reservation/${reservation.id}/qr`)}
                        className="flex items-center gap-2"
                      >
                        <QrCode className="w-4 h-4" />
                        Voir QR Code
                      </Button>
                      <Button
                        variant="destructive"
                        onClick={() => {
                          if (
                            window.confirm(
                              "Annuler cette réservation ? Le remboursement dépend de la politique d'annulation de la conciergerie (des frais peuvent être retenus si l'échéance est proche)."
                            )
                          ) {
                            cancelReservation(reservation.id);
                          }
                        }}
                      >
                        Annuler la réservation
                      </Button>
                    </div>
                  )}
                  {reservation.status === 'completed' && !reviewedReservations.has(reservation.id) && (
                    <Button
                      onClick={() => navigate(`/reservation/${reservation.id}/review`)}
                      className="flex items-center gap-2"
                    >
                      <Star className="w-4 h-4" />
                      Laisser un avis
                    </Button>
                  )}
                  {reservation.payment_status === 'paid' && reservation.status !== 'cancelled' && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => navigate(`/disputes?reservation=${reservation.id}`)}
                      className="flex items-center gap-2 text-muted-foreground"
                    >
                      <AlertTriangle className="w-4 h-4" />
                      Signaler un litige
                    </Button>
                  )}
                  {reservation.status === 'completed' && reviewedReservations.has(reservation.id) && (
                    <div className="flex items-center gap-2 text-sm text-muted-foreground">
                      <Star className="w-4 h-4 fill-yellow-400 text-yellow-400" />
                      <span>Vous avez laissé un avis</span>
                    </div>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
