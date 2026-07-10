import { useState, useEffect } from 'react';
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

export function useConcierges() {
  const [concierges, setConcierges] = useState<Concierge[]>([]);
  const [loading, setLoading] = useState(true);
  const { toast } = useToast();

  useEffect(() => {
    fetchConcierges();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fetchConcierges = async () => {
    try {
      const data = await api.listConcierges();
      setConcierges(data as Concierge[]);
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Erreur',
        description: 'Impossible de charger les conciergeries',
      });
    } finally {
      setLoading(false);
    }
  };

  return { concierges, loading, refetch: fetchConcierges };
}
