import { useState, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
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
  }, []);

  const fetchConcierges = async () => {
    try {
      const { data, error } = await supabase
        .from('concierge_services')
        .select('*')
        .eq('is_active', true)
        .order('created_at', { ascending: false });

      if (error) throw error;
      setConcierges(data || []);
    } catch (error: any) {
      toast({
        variant: "destructive",
        title: "Erreur",
        description: "Impossible de charger les conciergeries",
      });
    } finally {
      setLoading(false);
    }
  };

  return { concierges, loading, refetch: fetchConcierges };
}
