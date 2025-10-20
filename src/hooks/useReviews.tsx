import { useState, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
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
  rating: z.number().min(1, "Note minimum: 1").max(5, "Note maximum: 5"),
  comment: z.string().max(1000, "Commentaire trop long (max 1000 caractères)").optional(),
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
  }, [conciergeId]);

  const fetchReviews = async () => {
    if (!conciergeId) return;

    try {
      const { data, error } = await supabase
        .from('reviews')
        .select('*')
        .eq('concierge_id', conciergeId)
        .order('created_at', { ascending: false });

      if (error) throw error;

      // Enrich with cyclist info
      const enrichedReviews = await Promise.all(
        (data || []).map(async (review) => {
          const { data: profile } = await supabase
            .from('profiles')
            .select('full_name, email')
            .eq('id', review.cyclist_id)
            .maybeSingle();

          return {
            ...review,
            cyclist_name: profile?.full_name || 'Cycliste',
            cyclist_email: profile?.email || '',
          };
        })
      );

      setReviews(enrichedReviews);
    } catch (error: any) {
      console.error('Error fetching reviews:', error);
    } finally {
      setLoading(false);
    }
  };

  const fetchRatingStats = async () => {
    if (!conciergeId) return;

    try {
      const { data: avgData } = await supabase
        .rpc('get_concierge_average_rating', { concierge_uuid: conciergeId });
      
      const { data: countData } = await supabase
        .rpc('get_concierge_review_count', { concierge_uuid: conciergeId });

      setAverageRating(Number(avgData) || 0);
      setTotalReviews(Number(countData) || 0);
    } catch (error: any) {
      console.error('Error fetching rating stats:', error);
    }
  };

  const createReview = async (reservationId: string, rating: number, comment?: string) => {
    try {
      // Validate input
      const validatedData = reviewSchema.parse({ rating, comment: comment?.trim() || undefined });

      if (!user) {
        throw new Error('Vous devez être connecté pour laisser un avis');
      }

      // Get reservation details
      const { data: reservation, error: reservationError } = await supabase
        .from('reservations')
        .select('concierge_id, status')
        .eq('id', reservationId)
        .eq('cyclist_id', user.id)
        .maybeSingle();

      if (reservationError || !reservation) {
        throw new Error('Réservation introuvable');
      }

      if (reservation.status !== 'completed') {
        throw new Error('Vous pouvez uniquement noter les réservations terminées');
      }

      // Check if review already exists
      const { data: existingReview } = await supabase
        .from('reviews')
        .select('id')
        .eq('reservation_id', reservationId)
        .maybeSingle();

      if (existingReview) {
        throw new Error('Vous avez déjà noté cette réservation');
      }

      const { error } = await supabase
        .from('reviews')
        .insert({
          reservation_id: reservationId,
          concierge_id: reservation.concierge_id,
          cyclist_id: user.id,
          rating: validatedData.rating,
          comment: validatedData.comment || null,
        });

      if (error) throw error;

      toast({
        title: "Succès",
        description: "Votre avis a été publié",
      });

      await fetchReviews();
      await fetchRatingStats();
    } catch (error: any) {
      if (error instanceof z.ZodError) {
        toast({
          variant: "destructive",
          title: "Données invalides",
          description: error.errors[0].message,
        });
      } else {
        toast({
          variant: "destructive",
          title: "Erreur",
          description: error.message || "Impossible de publier l'avis",
        });
      }
      throw error;
    }
  };

  const updateReview = async (reviewId: string, rating: number, comment?: string) => {
    try {
      // Validate input
      const validatedData = reviewSchema.parse({ rating, comment: comment?.trim() || undefined });

      const { error } = await supabase
        .from('reviews')
        .update({
          rating: validatedData.rating,
          comment: validatedData.comment || null,
        })
        .eq('id', reviewId)
        .eq('cyclist_id', user?.id);

      if (error) throw error;

      toast({
        title: "Succès",
        description: "Votre avis a été mis à jour",
      });

      await fetchReviews();
      await fetchRatingStats();
    } catch (error: any) {
      if (error instanceof z.ZodError) {
        toast({
          variant: "destructive",
          title: "Données invalides",
          description: error.errors[0].message,
        });
      } else {
        toast({
          variant: "destructive",
          title: "Erreur",
          description: "Impossible de mettre à jour l'avis",
        });
      }
      throw error;
    }
  };

  const deleteReview = async (reviewId: string) => {
    try {
      const { error } = await supabase
        .from('reviews')
        .delete()
        .eq('id', reviewId)
        .eq('cyclist_id', user?.id);

      if (error) throw error;

      toast({
        title: "Succès",
        description: "Votre avis a été supprimé",
      });

      await fetchReviews();
      await fetchRatingStats();
    } catch (error: any) {
      toast({
        variant: "destructive",
        title: "Erreur",
        description: "Impossible de supprimer l'avis",
      });
      throw error;
    }
  };

  const canReview = async (reservationId: string): Promise<boolean> => {
    if (!user) return false;

    try {
      const { data: reservation } = await supabase
        .from('reservations')
        .select('status')
        .eq('id', reservationId)
        .eq('cyclist_id', user.id)
        .maybeSingle();

      if (!reservation || reservation.status !== 'completed') {
        return false;
      }

      const { data: existingReview } = await supabase
        .from('reviews')
        .select('id')
        .eq('reservation_id', reservationId)
        .maybeSingle();

      return !existingReview;
    } catch (error) {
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
