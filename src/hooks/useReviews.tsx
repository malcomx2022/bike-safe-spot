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
  cyclist_email?: string;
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
    try {
      const data = await api.listReviews(conciergeId);
      setReviews(data as Review[]);
    } catch (error: any) {
      console.error('Error fetching reviews:', error);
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
    } catch (error: any) {
      console.error('Error fetching rating stats:', error);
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
    } catch (error: any) {
      if (error instanceof z.ZodError) {
        toast({ variant: 'destructive', title: 'Données invalides', description: error.errors[0].message });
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
    } catch (error: any) {
      if (error instanceof z.ZodError) {
        toast({ variant: 'destructive', title: 'Données invalides', description: error.errors[0].message });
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
    } catch (error: any) {
      toast({ variant: 'destructive', title: 'Erreur', description: "Impossible de supprimer l'avis" });
      throw error;
    }
  };

  const canReview = async (reservationId: string): Promise<boolean> => {
    if (!user) return false;
    try {
      const { canReview } = await api.canReview(reservationId);
      return canReview;
    } catch {
      return false;
    }
  };

  return {
    reviews,
    loading,
    averageRating,
    totalReviews,
    createReview,
    updateReview,
    deleteReview,
    canReview,
    refetch: fetchReviews,
  };
}
