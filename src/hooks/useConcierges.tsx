import { useQuery } from '@tanstack/react-query';
import { api, ApiError } from '@/lib/api';
import type { HostStatus } from '@/lib/apiTypes';

export interface Concierge {
  id: string;
  name: string;
  address: string;
  city: string;
  postal_code: string;
  /** Nullable en base : une fiche sans coordonnées n'a pas de place sur la carte. */
  latitude: number | null;
  longitude: number | null;
  description: string | null;
  amenities: string[] | null;
  images: string[] | null;
  hourly_rate: number;
  daily_rate: number;
  weekly_rate?: number | null;
  monthly_rate?: number | null;
  cancellation_cutoff_hours?: number;
  cancellation_fee_rate?: number;
  capacity: number;
  is_active: boolean;
  owner_id: string;
  /** Note moyenne (null sans avis) et nombre d'avis, servis par la liste publique. */
  average_rating?: number | null;
  review_count?: number;
  /** Lot AL (D3) : qualité de l'hôte, seule donnée de l'hôte servie au public. */
  host_status?: HostStatus | null;
}

// Requête partagée via react-query : plusieurs composants de la page d'accueil
// consomment la même liste sans déclencher plusieurs appels réseau.
export function useConcierges() {
  const { data, isPending, error, refetch } = useQuery({
    queryKey: ['concierges'],
    queryFn: async () => (await api.listConcierges()) as Concierge[],
    staleTime: 60_000,
    // Deux tentatives au total. Le défaut de react-query en fait quatre avec un
    // backoff exponentiel : l'erreur ne s'affichait qu'au bout d'une quinzaine
    // de secondes de chargement muet. Une seconde tentative absorbe encore la
    // coupure brève, sans faire attendre l'utilisateur devant un écran vide.
    retry: 1,
  });

  return {
    concierges: data ?? [],
    loading: isPending,
    // Le hook ne produisait qu'un toast et rendait une liste vide : une panne
    // s'affichait « aucune conciergerie ne correspond à votre recherche ».
    error: error
      ? error instanceof ApiError
        ? error.message
        : 'Impossible de charger les conciergeries.'
      : null,
    refetch,
  };
}
