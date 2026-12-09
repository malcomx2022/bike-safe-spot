import { useCallback, useEffect, useState } from 'react';
import { useParams, Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { useReviews } from '@/hooks/useReviews';
import Navigation from '@/components/Navigation';
import ReviewForm from '@/components/ReviewForm';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Loader2, Star, AlertCircle } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { reservationStatusLabel } from '@/lib/reservationStatus';
import type { ReservationDTO } from '@/lib/apiTypes';

/** Pourquoi l'avis n'est pas ouvert. Chacune de ces raisons se lit à l'écran. */
type Blocker =
  | { kind: 'reviewed' }
  | { kind: 'not-finished'; status: string }
  | { kind: 'unavailable'; message: string; retryable?: boolean };

export default function ReviewPage() {
  const { reservationId } = useParams();
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const [reservation, setReservation] = useState<ReservationDTO | null>(null);
  const [blocker, setBlocker] = useState<Blocker | null>(null);
  const [loading, setLoading] = useState(true);
  const { createReview } = useReviews();

  const load = useCallback(
    async (id: string, userId: string) => {
      setLoading(true);
      setBlocker(null);
      try {
        const found = await api.getReservation(id);
        if (found.cyclist_id !== userId) {
          setBlocker({ kind: 'unavailable', message: "Cette réservation n'est pas la vôtre." });
          return;
        }
        setReservation(found);
        // Les quatre motifs de refus — introuvable, pas la vôtre, non terminée,
        // déjà notée — se réduisaient au même renvoi silencieux vers la liste.
        if (found.status !== 'completed') {
          setBlocker({ kind: 'not-finished', status: found.status });
        } else if (found.has_review) {
          setBlocker({ kind: 'reviewed' });
        }
      } catch (error) {
        setBlocker({
          kind: 'unavailable',
          // Lot AF (F9) : une panne passagère (réseau, 5xx, 429) se réessaie ; un refus (4xx) non.
          retryable: !(error instanceof ApiError) || error.status >= 500 || error.status === 429,
          message:
            error instanceof ApiError && error.status === 404
              ? 'Cette réservation est introuvable.'
              : error instanceof ApiError
                ? error.message
                : 'Impossible de charger cette réservation.',
        });
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (reservationId && user) load(reservationId, user.id);
  }, [reservationId, user, load]);

  const handleSubmit = async (rating: number, comment: string) => {
    if (!reservationId) return;
    await createReview(reservationId, rating, comment);
    navigate('/reservations');
  };

  if (authLoading || (loading && user)) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }

  // L'effet ne s'exécutait que `if (reservationId && user)` : sans session,
  // `loading` restait vrai et la page tournait indéfiniment sur un écran vide,
  // au lieu d'envoyer vers la connexion.
  if (!user) return <Navigate to="/auth" replace />;

  const conciergeName = reservation?.concierge_services?.name ?? 'la conciergerie';

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="user" />
      <main id="contenu" className="container mx-auto px-4 py-8 max-w-2xl">
        <Button variant="ghost" onClick={() => navigate('/reservations')} className="mb-6">
          ← Retour aux réservations
        </Button>

        {blocker ? (
          <Card>
            <CardHeader>
              <CardTitle as="h1" className="flex items-center gap-2">
                {blocker.kind === 'reviewed' ? (
                  <>
                    <Star className="w-5 h-5 fill-yellow-400 text-yellow-400" />
                    Avis déjà déposé
                  </>
                ) : (
                  <>
                    <AlertCircle className="w-5 h-5 text-muted-foreground" />
                    Avis indisponible
                  </>
                )}
              </CardTitle>
              <CardDescription>
                {blocker.kind === 'reviewed'
                  ? `Vous avez déjà noté votre séjour à ${conciergeName}. Un avis ne peut être déposé qu'une fois.`
                  : blocker.kind === 'not-finished'
                    ? `Cette réservation est « ${reservationStatusLabel(blocker.status)} ». Vous pourrez la noter une fois le séjour terminé.`
                    : blocker.message}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              {blocker.kind === 'unavailable' && blocker.retryable && reservationId && (
                <Button onClick={() => load(reservationId, user.id)}>Réessayer</Button>
              )}
              <Button variant="outline" onClick={() => navigate('/reservations')}>
                Retour à mes réservations
              </Button>
            </CardContent>
          </Card>
        ) : (
          <>
            <Card>
              <CardHeader>
                <CardTitle as="h1">Laisser un avis</CardTitle>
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
          </>
        )}
      </main>
    </div>
  );
}
