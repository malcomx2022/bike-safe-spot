import { useState, useEffect, useRef } from 'react';
import { api, ApiError } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';
import type { CommissionDTO, OwnerCommissionsDTO } from '@/lib/apiTypes';

/**
 * Le hook redéclarait sa propre forme de commission, plus étroite que le
 * contrat : les champs joints par le serveur (propriétaire, conciergerie, lot)
 * étaient invisibles des pages qui l'utilisent. Une seule source désormais.
 */
export type Commission = CommissionDTO;

export interface CommissionSettings {
  id: string;
  commission_rate: number;
  fixed_fee: number;
  description: string | null;
  is_active: boolean;
  created_at?: string;
}

/** Commissions par page (lot C : liste paginée et totalisée côté serveur). */
export const COMMISSIONS_PAGE_SIZE = 20;

type CommissionsPage = OwnerCommissionsDTO & {
  totals: OwnerCommissionsDTO['totals'] & { platform_revenue?: number };
};

export function useCommissions(scope: 'owner' | 'admin' = 'owner') {
  const [data, setData] = useState<CommissionsPage | null>(null);
  const [page, setPage] = useState(0);
  const loadSeq = useRef(0);
  const [settings, setSettings] = useState<CommissionSettings | null>(null);
  const [history, setHistory] = useState<CommissionSettings[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Le taux actif se chargeait dans un `console.error` : en cas d'échec, la page
  // affichait « aucun taux actif », ce qui n'est pas la même chose qu'un taux
  // qu'on n'a pas pu lire.
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const { toast } = useToast();

  useEffect(() => {
    fetchSettings();
  }, [scope]);

  useEffect(() => {
    fetchCommissions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, page]);

  const fetchCommissions = async () => {
    // Une page demandée plus tôt ne doit pas écraser celle qu'on affiche.
    const seq = ++loadSeq.current;
    setError(null);
    try {
      const params = { limit: COMMISSIONS_PAGE_SIZE, offset: page * COMMISSIONS_PAGE_SIZE };
      const next = scope === 'admin' ? await api.adminCommissions(params) : await api.myCommissions(params);
      if (seq !== loadSeq.current) return;
      setData(next);
    } catch (err) {
      if (seq !== loadSeq.current) return;
      // Un toast seul laissait la liste vide, indiscernable d'« aucune commission ».
      setError(err instanceof ApiError ? err.message : 'Impossible de charger les commissions.');
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  };

  const fetchSettings = async () => {
    setSettingsError(null);
    try {
      const data = await api.getCommissionSettings();
      setSettings(data as CommissionSettings | null);
    } catch (err) {
      setSettings(null);
      setSettingsError(
        err instanceof ApiError ? err.message : 'Impossible de charger le taux de commission.',
      );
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
  // La justification est exigée par le serveur : chaque version héritait sinon en
  // silence de la description de la précédente.
  const updateSettings = async (newRate: number, fixedFee: number, description: string) => {
    try {
      await api.createCommissionSettings({
        commission_rate: newRate,
        fixed_fee: fixedFee,
        description,
      });
      toast({ title: 'Succès', description: 'Nouvelle version de commission enregistrée' });
      fetchSettings();
      loadHistory();
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Erreur',
        description: error instanceof ApiError ? error.message : 'Impossible de mettre à jour la commission',
      });
    }
  };

  const refund = async (reservationId: string, reason: string) => {
    try {
      await api.refundReservation(reservationId, reason);
      toast({ title: 'Remboursé', description: 'La réservation a été remboursée' });
      fetchCommissions();
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Erreur',
        description: error instanceof ApiError ? error.message : 'Le remboursement a échoué',
      });
    }
  };

  return {
    commissions: data?.commissions ?? ([] as CommissionDTO[]),
    /** Totaux et effectifs par statut, calculés en base sur toutes les commissions. */
    totals: data?.totals ?? null,
    counts: data?.counts ?? null,
    total: data?.total ?? 0,
    page,
    setPage,
    pageSize: COMMISSIONS_PAGE_SIZE,
    settings,
    history,
    loading,
    error,
    settingsError,
    updateSettings,
    refund,
    loadHistory,
    refetch: fetchCommissions,
  };
}
