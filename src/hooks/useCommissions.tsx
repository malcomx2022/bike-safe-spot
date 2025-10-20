import { useState, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/hooks/use-toast';

export interface Commission {
  id: string;
  reservation_id: string;
  owner_id: string;
  commission_amount: number;
  platform_amount: number;
  owner_payout_amount: number;
  commission_rate: number;
  status: string;
  paid_at: string | null;
  created_at: string;
}

export interface CommissionSettings {
  id: string;
  commission_rate: number;
  description: string | null;
  is_active: boolean;
}

export function useCommissions() {
  const [commissions, setCommissions] = useState<Commission[]>([]);
  const [settings, setSettings] = useState<CommissionSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const { toast } = useToast();

  useEffect(() => {
    fetchCommissions();
    fetchSettings();
  }, []);

  const fetchCommissions = async () => {
    try {
      const { data, error } = await supabase
        .from('commissions')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) throw error;
      setCommissions(data || []);
    } catch (error: any) {
      toast({
        variant: "destructive",
        title: "Erreur",
        description: "Impossible de charger les commissions",
      });
    } finally {
      setLoading(false);
    }
  };

  const fetchSettings = async () => {
    try {
      const { data, error } = await supabase
        .from('commission_settings')
        .select('*')
        .eq('is_active', true)
        .single();

      if (error) throw error;
      setSettings(data);
    } catch (error: any) {
      console.error('Error fetching commission settings:', error);
    }
  };

  const updateSettings = async (newRate: number, description?: string) => {
    try {
      if (!settings) return;

      const { error } = await supabase
        .from('commission_settings')
        .update({ 
          commission_rate: newRate,
          description: description || settings.description
        })
        .eq('id', settings.id);

      if (error) throw error;

      toast({
        title: "Succès",
        description: "Taux de commission mis à jour",
      });
      
      fetchSettings();
    } catch (error: any) {
      toast({
        variant: "destructive",
        title: "Erreur",
        description: "Impossible de mettre à jour le taux de commission",
      });
    }
  };

  const markAsPaid = async (commissionId: string) => {
    try {
      const { error } = await supabase
        .from('commissions')
        .update({ 
          status: 'paid',
          paid_at: new Date().toISOString()
        })
        .eq('id', commissionId);

      if (error) throw error;

      toast({
        title: "Succès",
        description: "Commission marquée comme payée",
      });
      
      fetchCommissions();
    } catch (error: any) {
      toast({
        variant: "destructive",
        title: "Erreur",
        description: "Impossible de mettre à jour la commission",
      });
    }
  };

  return { 
    commissions, 
    settings, 
    loading, 
    updateSettings,
    markAsPaid,
    refetch: fetchCommissions 
  };
}
