import { useState, useEffect } from 'react';
import { api, ApiError } from '@/lib/api';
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
  fixed_fee: number;
  description: string | null;
  is_active: boolean;
  created_at?: string;
}

export function useCommissions(scope: 'owner' | 'admin' = 'owner') {
  const [commissions, setCommissions] = useState<Commission[]>([]);
  const [settings, setSettings] = useState<CommissionSettings | null>(null);
  const [history, setHistory] = useState<CommissionSettings[]>([]);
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

  const loadHistory = async () => {
    try {
      setHistory((await api.commissionSettingsHistory()) as CommissionSettings[]);
    } catch {
      /* admin-only; ignore for non-admin */
    }
  };

  // Creates a new active commission version (rate + fixed fee); past rates are kept.
  const updateSettings = async (newRate: number, fixedFee = 0, description?: string) => {
    try {
      await api.createCommissionSettings({
        commission_rate: newRate,
        fixed_fee: fixedFee,
        description: description ?? settings?.description ?? null,
      });
      toast({ title: 'Succès', description: 'Nouvelle version de commission enregistrée' });
      fetchSettings();
      loadHistory();
    } catch (error: any) {
      toast({
        variant: 'destructive',
        title: 'Erreur',
        description: error instanceof ApiError ? error.message : 'Impossible de mettre à jour la commission',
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

  const refund = async (reservationId: string) => {
    try {
      await api.refundReservation(reservationId);
      toast({ title: 'Remboursé', description: 'La réservation a été remboursée' });
      fetchCommissions();
    } catch (error: any) {
      toast({
        variant: 'destructive',
        title: 'Erreur',
        description: error instanceof ApiError ? error.message : 'Le remboursement a échoué',
      });
    }
  };

  return {
    commissions,
    settings,
    history,
    loading,
    updateSettings,
    markAsPaid,
    refund,
    loadHistory,
    refetch: fetchCommissions,
  };
}
