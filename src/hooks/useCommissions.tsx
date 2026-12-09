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
  /** Lot AL (P2B) : date de prise d'effet ; une hausse attend 15 jours. */
  effective_from?: string;
  status?: 'in_force' | 'scheduled' | 'cancelled' | 'superseded';
  /** `GET /commission-settings` : hausse programmée à venir, ou `null`. */
  scheduled?: CommissionSettings | null;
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
  // Lot U : l'historique des taux échouait en silence (liste simplement absente).
  const [historyError, setHistoryError] = useState<string | null>(null);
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

  // Réservé à l'admin : la page ne l'appelle que pour lui.
  const loadHistory = async () => {
    setHistoryError(null);
    try {
      setHistory((await api.commissionSettingsHistory()) as CommissionSettings[]);
    } catch (err) {
      setHistoryError(err instanceof ApiError ? err.message : 'Impossible de charger l’historique des taux.');
    }
  };

  // Creates a new active commission version (rate + fixed fee); past rates are kept.
  // La justification est exigée par le serveur : chaque version héritait sinon en
  // silence de la description de la précédente.
  // Lot O : renvoie `true` si la version est enregistrée — la page ne vide sa saisie qu'alors
  // (un refus du serveur effaçait taux, frais et justification à retaper).
  const updateSettings = async (newRate: number, fixedFee: number, description: string): Promise<boolean> => {
    try {
      const created = await api.createCommissionSettings({
        commission_rate: newRate,
        fixed_fee: fixedFee,
        description,
      });
      // Lot AL (P2B) : une hausse est programmée et annoncée aux hôtes, pas appliquée.
      if (created.status === 'scheduled' && created.effective_from) {
        toast({
          title: 'Hausse programmée',
          description: `Elle prendra effet le ${new Date(created.effective_from).toLocaleDateString('fr-FR')} ; ${created.hosts_notified ?? 0} hôte(s) prévenu(s) par email.`,
        });
      } else {
        toast({ title: 'Succès', description: 'Nouvelle version de commission enregistrée' });
      }
      fetchSettings();
      loadHistory();
      return true;
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Erreur',
        description: error instanceof ApiError ? error.message : 'Impossible de mettre à jour la commission',
      });
      return false;
    }
  };

  /** Lot AL : retire une hausse programmée avant sa prise d'effet. */
  const cancelScheduled = async (id: string): Promise<boolean> => {
    try {
      const res = await api.cancelCommissionSettings(id);
      if (res.status !== 'cancelled') return false;
      toast({ title: 'Hausse retirée', description: 'Le taux actuel reste en vigueur.' });
      fetchSettings();
      loadHistory();
      return true;
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Erreur',
        description: error instanceof ApiError ? error.message : 'Impossible de retirer cette hausse',
      });
      return false;
    }
  };

  /** Lot O : `true` si le remboursement est fait — sinon la boîte reste ouverte, motif gardé. */
  const refund = async (reservationId: string, reason: string): Promise<boolean> => {
    try {
      await api.refundReservation(reservationId, reason);
      toast({ title: 'Remboursé', description: 'La réservation a été remboursée' });
      fetchCommissions();
      return true;
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Erreur',
        description: error instanceof ApiError ? error.message : 'Le remboursement a échoué',
      });
      return false;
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
    historyError,
    loading,
    error,
    settingsError,
    updateSettings,
    cancelScheduled,
    refund,
    loadHistory,
    refetch: fetchCommissions,
  };
}
