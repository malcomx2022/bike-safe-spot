import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';

export interface Concierge {
  id: string;
  name: string;
  address: string;
  city: string;
  postal_code: string;
  latitude: number;
  longitude: number;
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
}

// Requête partagée via react-query : plusieurs composants de la page d'accueil
// consomment la même liste sans déclencher plusieurs appels réseau.
export function useConcierges() {
  const { toast } = useToast();
  const { data, isPending, isError, refetch } = useQuery({
    queryKey: ['concierges'],
    queryFn: async () => (await api.listConcierges()) as Concierge[],
    staleTime: 60_000,
  });

  useEffect(() => {
    if (isError) {
      toast({
        variant: 'destructive',
        title: 'Erreur',
        description: 'Impossible de charger les conciergeries',
      });
    }
  }, [isError, toast]);

  return {
    concierges: data ?? [],
    loading: isPending,
    refetch,
  };
}
