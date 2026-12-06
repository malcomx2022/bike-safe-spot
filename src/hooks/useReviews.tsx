import { useState, useEffect } from 'react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';
import { z } from 'zod';

export interface Review {
  id: string;
  reservation_id: string;
  concierge_id: string;
  cyclist_id: string;
  rating: number;
  comment: string | null;
  created_at: string;
  updated_at: string;
  cyclist_name?: string;
  // Pas d'email : les avis sont publics (cf. server/src/serializers.ts).
}

const reviewSchema = z.object({
  rating: z.number().min(1, 'Note minimum: 1').max(5, 'Note maximum: 5'),
  comment: z.string().max(1000, 'Commentaire trop long (max 1000 caractères)').optional(),
});

export function useReviews(conciergeId?: string) {
  const [reviews, setReviews] = useState<Review[]>([]);
  const [loading, setLoading] = useState(true);
  const [averageRating, setAverageRating] = useState<number>(0);
  const [totalReviews, setTotalReviews] = useState<number>(0);
  // Les deux chargements finissaient dans `console.error` : une conciergerie
  // notée 4,7/5 sur 3 avis s'affichait « Avis (0) » et « Aucun avis pour le
  // moment », sans que rien ne signale la panne.
  const [error, setError] = useState<string | null>(null);
  const { user } = useAuth();
  const { toast } = useToast();

  useEffect(() => {
    if (conciergeId) {
      fetchReviews();
      fetchRatingStats();
    } else {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conciergeId]);

  const fetchReviews = async () => {
    if (!conciergeId) return;
    setError(null);
    try {
      const data = await api.listReviews(conciergeId);
      setReviews(data as Review[]);
    } catch (err) {
      setReviews([]);
      setError(err instanceof ApiError ? err.message : 'Impossible de charger les avis.');
    } finally {
      setLoading(false);
    }
  };

  const fetchRatingStats = async () => {
    if (!conciergeId) return;
    try {
      const stats = await api.reviewStats(conciergeId);
      setAverageRating(Number(stats.average) || 0);
      setTotalReviews(Number(stats.count) || 0);
    } catch (err) {
      // La note affichée doit disparaître plutôt que retomber à zéro : « 0/5 »
      // est un jugement, l'absence de note n'en est pas un.
      setAverageRating(0);
      setTotalReviews(0);
      setError(err instanceof ApiError ? err.message : 'Impossible de charger les avis.');
    }
  };

  const createReview = async (reservationId: string, rating: number, comment?: string) => {
    try {
      const validated = reviewSchema.parse({ rating, comment: comment?.trim() || undefined });
      if (!user) throw new Error('Vous devez être connecté pour laisser un avis');

      await api.createReview({
        reservation_id: reservationId,
        rating: validated.rating,
        comment: validated.comment || null,
      });

      toast({ title: 'Succès', description: 'Votre avis a été publié' });
      await fetchReviews();
      await fetchRatingStats();
    } catch (error) {
      if (error instanceof z.ZodError) {
        toast({ variant: 'destructive', title: 'Données invalides', description: error.issues[0].message });
      } else {
        toast({
          variant: 'destructive',
          title: 'Erreur',
          description: error instanceof ApiError ? error.message : error.message || "Impossible de publier l'avis",
        });
      }
      throw error;
    }
  };

  const updateReview = async (reviewId: string, rating: number, comment?: string) => {
    try {
      const validated = reviewSchema.parse({ rating, comment: comment?.trim() || undefined });
      await api.updateReview(reviewId, { rating: validated.rating, comment: validated.comment || null });
      toast({ title: 'Succès', description: 'Votre avis a été mis à jour' });
      await fetchReviews();
      await fetchRatingStats();
    } catch (error) {
      if (error instanceof z.ZodError) {
        toast({ variant: 'destructive', title: 'Données invalides', description: error.issues[0].message });
      } else {
        toast({ variant: 'destructive', title: 'Erreur', description: "Impossible de mettre à jour l'avis" });
      }
      throw error;
    }
  };

  const deleteReview = async (reviewId: string) => {
    try {
      await api.deleteReview(reviewId);
      toast({ title: 'Succès', description: 'Votre avis a été supprimé' });
      await fetchReviews();
      await fetchRatingStats();
    } catch (error) {
      toast({ variant: 'destructive', title: 'Erreur', description: "Impossible de supprimer l'avis" });
      throw error;
    }
  };

  /**
   * `null` quand la question n'a pas pu être posée : un `false` sur erreur
   * masquait le bouton « Laisser un avis » comme si le droit était refusé.
   */
  const canReview = async (reservationId: string): Promise<boolean | null> => {
    if (!user) return false;
    try {
      const { canReview } = await api.canReview(reservationId);
      return canReview;
    } catch {
      return null;
    }
  };

  const reload = async () => {
    setLoading(true);
    await Promise.all([fetchReviews(), fetchRatingStats()]);
  };

  return {
    reviews,
    loading,
    error,
    averageRating,
    totalReviews,
    createReview,
    updateReview,
    deleteReview,
    canReview,
    refetch: reload,
  };
}
