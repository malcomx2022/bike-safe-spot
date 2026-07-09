import { useState, useEffect } from 'react';
import { api } from '@/lib/api';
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

export function useCommissions(scope: 'owner' | 'admin' = 'owner') {
  const [commissions, setCommissions] = useState<Commission[]>([]);
  const [settings, setSettings] = useState<CommissionSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const { toast } = useToast();

  useEffect(() => {
    fetchCommissions();
    fetchSettings();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope]);

  const fetchCommissions = async () => {
    try {
      const data = await api.listCommissions(scope);
      setCommissions(data as Commission[]);
    } catch (error: any) {
      toast({ variant: 'destructive', title: 'Erreur', description: 'Impossible de charger les commissions' });
    } finally {
      setLoading(false);
    }
  };

  const fetchSettings = async () => {
    try {
      const data = await api.getCommissionSettings();
      setSettings(data as CommissionSettings | null);
    } catch (error: any) {
      console.error('Error fetching commission settings:', error);
    }
  };

  const updateSettings = async (newRate: number, description?: string) => {
    try {
      if (!settings) return;
      await api.updateCommissionSettings(settings.id, newRate, description ?? settings.description);
      toast({ title: 'Succès', description: 'Taux de commission mis à jour' });
      fetchSettings();
    } catch (error: any) {
      toast({
        variant: 'destructive',
        title: 'Erreur',
        description: 'Impossible de mettre à jour le taux de commission',
      });
    }
  };

  const markAsPaid = async (commissionId: string) => {
    try {
      await api.payCommission(commissionId);
      toast({ title: 'Succès', description: 'Commission marquée comme payée' });
      fetchCommissions();
    } catch (error: any) {
      toast({ variant: 'destructive', title: 'Erreur', description: 'Impossible de mettre à jour la commission' });
    }
  };

  return {
    commissions,
    settings,
    loading,
    updateSettings,
    markAsPaid,
    refetch: fetchCommissions,
  };
}
