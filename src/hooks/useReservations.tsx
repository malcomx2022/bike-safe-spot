import { useState, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';

export interface Reservation {
  id: string;
  cyclist_id: string;
  concierge_id: string;
  start_date: string;
  end_date: string;
  total_amount: number;
  status: string;
  payment_status: string;
  special_requests: string | null;
  created_at: string;
}

export function useReservations() {
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [loading, setLoading] = useState(true);
  const { user } = useAuth();
  const { toast } = useToast();

  useEffect(() => {
    if (user) {
      fetchReservations();
    }
  }, [user]);

  const fetchReservations = async () => {
    if (!user) return;
    
    try {
      const { data, error } = await supabase
        .from('reservations')
        .select('*')
        .eq('cyclist_id', user.id)
        .order('created_at', { ascending: false });

      if (error) throw error;
      setReservations(data || []);
    } catch (error: any) {
      toast({
        variant: "destructive",
        title: "Erreur",
        description: "Impossible de charger vos réservations",
      });
    } finally {
      setLoading(false);
    }
  };

  const createReservation = async (data: {
    concierge_id: string;
    start_date: string;
    end_date: string;
    total_amount: number;
    special_requests?: string;
  }) => {
    if (!user) {
      toast({
        variant: "destructive",
        title: "Non authentifié",
        description: "Vous devez être connecté pour réserver",
      });
      return { error: new Error('Not authenticated') };
    }

    try {
      const { data: reservation, error } = await supabase
        .from('reservations')
        .insert({
          cyclist_id: user.id,
          concierge_id: data.concierge_id,
          start_date: data.start_date,
          end_date: data.end_date,
          total_amount: data.total_amount,
          special_requests: data.special_requests || null,
          status: 'pending',
          payment_status: 'pending',
        })
        .select()
        .single();

      if (error) throw error;

      // Create validation code for the reservation
      try {
        const pinCode = Math.floor(1000 + Math.random() * 9000).toString();
        const qrCode = `BIKE-${reservation.id}-${pinCode}-${Date.now()}`;

        await supabase
          .from('validation_codes')
          .insert({
            reservation_id: reservation.id,
            qr_code: qrCode,
            pin_code: pinCode,
          });
      } catch (validationError) {
        console.error('Error creating validation code:', validationError);
      }

      toast({
        title: "Réservation créée",
        description: "Votre réservation a été enregistrée avec succès",
      });

      await fetchReservations();
      return { data: reservation, error: null };
    } catch (error: any) {
      toast({
        variant: "destructive",
        title: "Erreur de réservation",
        description: error.message || "Impossible de créer la réservation",
      });
      return { data: null, error };
    }
  };

  const cancelReservation = async (reservationId: string) => {
    try {
      const { error } = await supabase
        .from('reservations')
        .update({ status: 'cancelled' })
        .eq('id', reservationId)
        .eq('cyclist_id', user?.id);

      if (error) throw error;

      toast({
        title: "Réservation annulée",
        description: "Votre réservation a été annulée",
      });

      await fetchReservations();
      return { error: null };
    } catch (error: any) {
      toast({
        variant: "destructive",
        title: "Erreur",
        description: "Impossible d'annuler la réservation",
      });
      return { error };
    }
  };

  return {
    reservations,
    loading,
    createReservation,
    cancelReservation,
    refetch: fetchReservations,
  };
}
