import { useState, useEffect } from 'react';
import { useParams, Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { useReviews } from '@/hooks/useReviews';
import Navigation from '@/components/Navigation';
import ReviewForm from '@/components/ReviewForm';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Loader2 } from 'lucide-react';
import { api } from '@/lib/api';

export default function ReviewPage() {
  const { reservationId } = useParams();
  const { user, userRole, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const [conciergeId, setConciergeId] = useState<string>('');
  const [conciergeName, setConciergeName] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [canLeaveReview, setCanLeaveReview] = useState(false);
  const { createReview, canReview } = useReviews();

  useEffect(() => {
    if (reservationId && user) {
      checkReservationAndFetchDetails();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reservationId, user]);

  const checkReservationAndFetchDetails = async () => {
    if (!reservationId) return;

    try {
      // Check if user can review
      const canReviewResult = await canReview(reservationId);
      setCanLeaveReview(canReviewResult);

      if (!canReviewResult) {
        navigate('/reservations');
        return;
      }

      // Fetch reservation details (includes nested concierge_services)
      const reservation = await api.getReservation(reservationId);

      if (!reservation || reservation.cyclist_id !== user?.id) {
        navigate('/reservations');
        return;
      }

      setConciergeId(reservation.concierge_id);
      setConciergeName(reservation.concierge_services?.name || 'Conciergerie');
    } catch (error) {
      console.error('Error:', error);
      navigate('/reservations');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (rating: number, comment: string) => {
    if (!reservationId) return;
    await createReview(reservationId, rating, comment);
    navigate('/reservations');
  };

  if (authLoading || loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }

  if (!user || !canLeaveReview) {
    return <Navigate to="/reservations" replace />;
  }

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="user" />
      <div className="container mx-auto px-4 py-8 max-w-2xl">
        <Button
          variant="ghost"
          onClick={() => navigate('/reservations')}
          className="mb-6"
        >
          ← Retour aux réservations
        </Button>

        <Card>
          <CardHeader>
            <CardTitle>Laisser un avis</CardTitle>
            <CardDescription>
              Comment s'est passée votre expérience à {conciergeName} ?
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ReviewForm onSubmit={handleSubmit} />
          </CardContent>
        </Card>

        <div className="mt-4 p-4 bg-muted rounded-lg text-sm text-muted-foreground">
          <p className="font-semibold mb-2">Votre avis est important</p>
          <ul className="space-y-1 list-disc list-inside">
            <li>Soyez honnête et constructif</li>
            <li>Décrivez votre expérience réelle</li>
            <li>Respectez les règles de courtoisie</li>
          </ul>
        </div>
      </div>
    </div>
  );
}
