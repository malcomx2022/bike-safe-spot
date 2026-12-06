import { useState, useEffect } from 'react';
import { formatMoney } from '@/lib/money';
import { api, ApiError } from '@/lib/api';
import type { ReservationDTO } from '@/lib/apiTypes';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';

// Le contrat d'API est décrit une seule fois dans apiTypes : la réponse porte
// notamment `concierge_services` (nom, adresse, politique d'annulation), qu'un
// type local redéclaré ici masquerait aux consommateurs.
export type Reservation = ReservationDTO;

export function useReservations() {
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [loading, setLoading] = useState(true);
  // Le hook ne remontait que le toast : un échec de chargement s'affichait donc
  // comme « vous n'avez pas encore de réservation », un compte vide.
  const [error, setError] = useState<string | null>(null);
  const { user } = useAuth();
  const { toast } = useToast();

  useEffect(() => {
    if (user) {
      fetchReservations();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  const fetchReservations = async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const data = await api.listReservations({ scope: 'mine' });
      setReservations(data);
    } catch (err) {
      setReservations([]);
      setError(err instanceof ApiError ? err.message : 'Impossible de charger vos réservations');
    } finally {
      setLoading(false);
    }
  };

  const createReservation = async (data: {
    concierge_id: string;
    start_date: string;
    end_date: string;
    total_amount?: number; // ignored — the server computes the authoritative price
    special_requests?: string;
  }) => {
    if (!user) {
      toast({
        variant: 'destructive',
        title: 'Non authentifié',
        description: 'Vous devez être connecté pour réserver',
      });
      return { error: new Error('Not authenticated') };
    }

    try {
      const reservation = await api.createReservation({
        concierge_id: data.concierge_id,
        start_date: data.start_date,
        end_date: data.end_date,
        special_requests: data.special_requests || null,
      });
      toast({
        title: 'Réservation créée',
        description: 'Votre réservation a été enregistrée avec succès',
      });
      await fetchReservations();
      return { data: reservation, error: null };
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Erreur de réservation',
        description: error instanceof ApiError ? error.message : 'Impossible de créer la réservation',
      });
      return { data: null, error };
    }
  };

  const cancelReservation = async (reservationId: string) => {
    try {
      const result = await api.cancelReservation(reservationId);
      const refund = Number(result?.refund_amount ?? 0);
      const fee = Number(result?.cancellation_fee ?? 0);
      const description =
        refund > 0
          ? fee > 0
            ? `Remboursement de ${formatMoney(refund)} (frais d'annulation retenus : ${formatMoney(fee)}).`
            : `Remboursement intégral de ${formatMoney(refund)}.`
          : 'Votre réservation a été annulée.';
      toast({ title: 'Réservation annulée', description });
      await fetchReservations();
      return { data: result, error: null };
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Erreur',
        description: error instanceof ApiError ? error.message : "Impossible d'annuler la réservation",
      });
      return { error };
    }
  };

  return {
    reservations,
    loading,
    error,
    createReservation,
    cancelReservation,
    refetch: fetchReservations,
  };
}
