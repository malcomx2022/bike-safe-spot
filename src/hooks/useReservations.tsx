import { useState, useEffect } from 'react';
import { formatMoney } from '@/lib/money';
import { api, ApiError } from '@/lib/api';
import type { ReservationCountsDTO, ReservationDTO } from '@/lib/apiTypes';
import { useStaleGuard } from '@/hooks/useStaleGuard';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';

// Le contrat d'API est décrit une seule fois dans apiTypes : la réponse porte
// notamment `concierge_services` (nom, adresse, politique d'annulation), qu'un
// type local redéclaré ici masquerait aux consommateurs.
export type Reservation = ReservationDTO;

/** Lot J : taille d'une page de « Mes réservations » ; la suite se charge à la demande. */
export const RESERVATIONS_PAGE_SIZE = 100;

/**
 * `load: false` (lot U) : le hook ne sert qu'à créer une réservation (fiche d'un site) — il ne
 * charge pas la liste du cycliste, inutile à chaque ouverture de fiche.
 */
export function useReservations({ load = true }: { load?: boolean } = {}) {
  const [reservations, setReservations] = useState<Reservation[]>([]);
  // Lot J : comptes calculés en base (onglets, « N sur M ») — jamais la longueur de la page.
  const [counts, setCounts] = useState<ReservationCountsDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  // Le hook ne remontait que le toast : un échec de chargement s'affichait donc
  // comme « vous n'avez pas encore de réservation », un compte vide.
  const [error, setError] = useState<string | null>(null);
  const { user } = useAuth();
  const { toast } = useToast();
  const beginLoad = useStaleGuard();

  useEffect(() => {
    if (user && load) {
      fetchReservations();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  const fetchReservations = async () => {
    if (!user) return;
    const stale = beginLoad();
    setLoading(true);
    // Une page suivante en cours devient périmée : son indicateur ne doit pas rester allumé.
    setLoadingMore(false);
    setError(null);
    try {
      const [data, totals] = await Promise.all([
        api.listReservations({ scope: 'mine', limit: RESERVATIONS_PAGE_SIZE }),
        api.reservationCounts({ scope: 'mine' }),
      ]);
      if (stale()) return;
      setReservations(data);
      setCounts(totals);
    } catch (err) {
      if (stale()) return;
      setReservations([]);
      setCounts(null);
      setError(err instanceof ApiError ? err.message : 'Impossible de charger vos réservations');
    } finally {
      if (!stale()) setLoading(false);
    }
  };

  /** Lot J : page suivante, ajoutée à la liste (une ligne déjà affichée n'est pas répétée). */
  const loadMore = async () => {
    if (!user || loadingMore) return;
    const stale = beginLoad();
    setLoadingMore(true);
    try {
      const next = await api.listReservations({
        scope: 'mine',
        limit: RESERVATIONS_PAGE_SIZE,
        offset: reservations.length,
      });
      if (stale()) return;
      setReservations((current) => {
        const seen = new Set(current.map((r) => r.id));
        return [...current, ...next.filter((r) => !seen.has(r.id))];
      });
    } catch (err) {
      if (stale()) return;
      toast({
        variant: 'destructive',
        title: 'Chargement impossible',
        description: err instanceof ApiError ? err.message : 'Impossible de charger les réservations suivantes',
      });
    } finally {
      if (!stale()) setLoadingMore(false);
    }
  };

  const total = counts?.total ?? reservations.length;
  const hasMore = reservations.length < total;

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
      return { error: new Error('Non authentifié') };
    }

    try {
      const reservation = await api.createReservation({
        concierge_id: data.concierge_id,
        start_date: data.start_date,
        end_date: data.end_date,
        special_requests: data.special_requests || null,
      });
      // Lot U : une réservation impayée est annulée au bout de 30 min — le message le dit.
      toast({
        title: 'Réservation créée',
        description: 'Réglez-la maintenant : sans paiement sous 30 minutes, elle est annulée.',
      });
      if (load) await fetchReservations();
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
    counts,
    total,
    hasMore,
    loading,
    loadingMore,
    loadMore,
    error,
    createReservation,
    cancelReservation,
    refetch: fetchReservations,
  };
}
