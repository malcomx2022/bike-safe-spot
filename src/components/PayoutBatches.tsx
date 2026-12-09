import { useEffect, useState, useCallback, useRef } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Loader2, PlayCircle, RefreshCw, XCircle, Banknote, CheckCircle, Clock, AlertTriangle, Download, FileText } from 'lucide-react';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { api, ApiError, saveBlob } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { useToast } from '@/hooks/use-toast';
import { payoutOutcome, type Outcome } from '@/lib/payoutOutcome';
import ListPager from '@/components/ListPager';

interface Payout {
  id: string;
  reference: string;
  owner_id: string;
  amount: number;
  commission_count: number;
  status: 'pending' | 'processing' | 'paid' | 'failed' | 'cancelled';
  period_start: string | null;
  period_end: string | null;
  attempts: number;
  failure_reason: string | null;
  /** Pénalités d'annulation compensées : `amount` est le net viré. */
  penalty_amount?: number;
  processed_at: string | null;
  created_at: string;
  owner_profile?: { full_name: string | null; email: string | null };
}

const STATUS: Record<Payout['status'], { label: string; variant: 'default' | 'secondary' | 'destructive' | 'outline'; icon: typeof Clock }> = {
  pending: { label: 'En attente', variant: 'outline', icon: Clock },
  processing: { label: 'En cours', variant: 'secondary', icon: Loader2 },
  paid: { label: 'Versé', variant: 'default', icon: CheckCircle },
  failed: { label: 'Échec', variant: 'destructive', icon: AlertTriangle },
  cancelled: { label: 'Annulé', variant: 'secondary', icon: XCircle },
};

/** Repli si le serveur introduit un statut que ce composant ne connaît pas encore. */
const statusOf = (status: string) =>
  STATUS[status as Payout['status']] ?? { label: status, variant: 'secondary' as const, icon: Clock };

/** Lots par page (lot C : la liste est paginée côté serveur). */
export const PAYOUTS_PAGE_SIZE = 20;

/**
 * `onBatchesChanged` prévient la page hôte : générer, verser ou annuler un lot
 * change le rattachement des commissions qu'elle affiche à côté.
 */
export default function PayoutBatches({ onBatchesChanged }: { onBatchesChanged?: () => void } = {}) {
  const { toast } = useToast();
  const [payouts, setPayouts] = useState<Payout[]>([]);
  const [page, setPage] = useState(0);
  const [total, setTotal] = useState(0);
  // Reste à verser sur tous les lots, calculé par le serveur (pas sur la seule page).
  const [dueTotal, setDueTotal] = useState(0);
  const loadSeq = useRef(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null); // payout id or 'run'
  const [loadError, setLoadError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<{ payout: Payout; action: 'process' | 'cancel' } | null>(null);

  const load = useCallback(async () => {
    // Un changement de page rapide ne doit pas laisser une réponse plus ancienne écraser la page affichée.
    const seq = ++loadSeq.current;
    setLoadError(null);
    try {
      const data = await api.listPayouts('admin', {
        limit: PAYOUTS_PAGE_SIZE,
        offset: page * PAYOUTS_PAGE_SIZE,
      });
      if (seq !== loadSeq.current) return;
      // Dernière page vidée (lot annulé) : revenir à la précédente.
      if (data.payouts.length === 0 && page > 0 && data.total > 0) {
        setPage(Math.max(0, Math.ceil(data.total / PAYOUTS_PAGE_SIZE) - 1));
        return;
      }
      setPayouts(data.payouts as Payout[]);
      setTotal(data.total);
      setDueTotal(data.due_total);
    } catch (error) {
      if (seq !== loadSeq.current) return;
      // Un toast seul laissait la liste vide, indiscernable d'« aucun lot ».
      setLoadError(
        error instanceof ApiError ? error.message : 'Impossible de charger les reversements.',
      );
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [page]);

  useEffect(() => {
    load();
  }, [load]);

  /**
   * Lot AI (F1) : le message dit ce que le serveur a fait, pas ce qu'on lui a demandé — « Succès »
   * n'est affiché que si `ok` le décide sur la réponse (aucun lot créé, virement en échec ou en
   * cours ne sont pas des succès).
   */
  const act = async <T,>(key: string, fn: () => Promise<T>, ok: string | ((result: T) => Outcome)) => {
    setBusy(key);
    try {
      const result = await fn();
      const outcome: Outcome = typeof ok === 'string' ? { title: 'Succès', description: ok } : ok(result);
      toast(outcome);
      await load();
      onBatchesChanged?.();
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Erreur',
        description: error instanceof ApiError ? error.message : 'Opération impossible',
      });
    } finally {
      setBusy(null);
    }
  };

  const exportCsv = async () => {
    setBusy('csv');
    try {
      const blob = await api.exportPayoutsCsv('admin');
      saveBlob(blob, 'reversements.csv');
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Erreur',
        description: error instanceof ApiError ? error.message : 'Export CSV impossible',
      });
    } finally {
      setBusy(null);
    }
  };

  const downloadBordereau = async (id: string, reference: string) => {
    setBusy(`pdf-${id}`);
    try {
      const blob = await api.downloadPayoutBordereau(id);
      saveBlob(blob, `bordereau-${reference}.pdf`);
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Erreur',
        description: error instanceof ApiError ? error.message : 'Téléchargement impossible',
      });
    } finally {
      setBusy(null);
    }
  };

  const generate = () =>
    act(
      'run',
      async () => {
        return api.runPayouts({ auto_process: false });
      },
      ({ created }) =>
        created > 0
          ? { title: 'Reversements générés', description: `${created} lot(s) de reversement créé(s).` }
          : { title: 'Rien à générer', description: 'Aucune commission due à regrouper pour le moment.' },
    );

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="w-6 h-6 animate-spin" />
      </div>
    );
  }

  const confirmAction = async () => {
    if (!confirming) return;
    const { payout, action } = confirming;
    setConfirming(null);
    if (action === 'process') {
      await act(payout.id, () => api.processPayout(payout.id), payoutOutcome('versé'));
    } else {
      await act(payout.id, () => api.cancelPayout(payout.id), `Reversement ${payout.reference} annulé`);
    }
  };

  return (
    <>
    <Card>
      <CardHeader>
        <div className="flex flex-wrap justify-between items-center gap-3">
          <div>
            <CardTitle>Lots de reversement</CardTitle>
            <CardDescription>
              Regroupez les commissions dues par propriétaire, puis versez-les (avec relance en cas d'échec).
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={exportCsv} disabled={busy === 'csv'} className="flex items-center gap-2">
              {busy === 'csv' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
              Exporter CSV
            </Button>
            <Button onClick={generate} disabled={busy === 'run'} className="flex items-center gap-2">
              {busy === 'run' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Banknote className="w-4 h-4" />}
              Générer les reversements
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {loadError ? (
          <div className="text-center py-10 space-y-3">
            <p className="text-muted-foreground">{loadError}</p>
            <Button variant="outline" onClick={load}>
              Réessayer
            </Button>
          </div>
        ) : payouts.length === 0 ? (
          <div className="text-center py-10 text-muted-foreground">
            <Banknote className="w-12 h-12 mx-auto mb-2 opacity-50" />
            <p>Aucun lot de reversement. Cliquez sur « Générer les reversements » pour regrouper les commissions dues.</p>
          </div>
        ) : (
          <>
            {dueTotal > 0 && (
              <p className="text-sm text-muted-foreground mb-4">
                Reste à verser : <span className="font-semibold text-foreground">{formatMoney(dueTotal)}</span>
              </p>
            )}
            <div className="space-y-3">
              {payouts.map((p) => {
                const s = statusOf(p.status);
                const Icon = s.icon;
                const isBusy = busy === p.id;
                return (
                  <div key={p.id} className="border rounded-lg p-4">
                    <div className="flex flex-wrap justify-between items-start gap-3 mb-2">
                      <div>
                        <div className="flex items-center gap-2 mb-1">
                          <span className="font-mono text-sm">{p.reference}</span>
                          <Badge variant={s.variant} className="flex items-center gap-1">
                            <Icon className={`w-3 h-3 ${p.status === 'processing' ? 'animate-spin' : ''}`} />
                            {s.label}
                          </Badge>
                        </div>
                        <p className="text-sm font-medium">{p.owner_profile?.full_name || 'Propriétaire'}</p>
                        <p className="text-xs text-muted-foreground">{p.owner_profile?.email}</p>
                      </div>
                      <div className="text-right">
                        <p className="text-2xl font-bold text-primary">{formatMoney(p.amount)}</p>
                        <p className="text-xs text-muted-foreground">
                          {p.commission_count} commission{p.commission_count > 1 ? 's' : ''}
                          {p.penalty_amount ? ` · ${formatMoney(p.penalty_amount)} de pénalités déduites` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      <span>Créé le {format(new Date(p.created_at), 'dd MMM yyyy', { locale: fr })}</span>
                      {p.processed_at && (
                        <span>Versé le {format(new Date(p.processed_at), 'dd MMM yyyy à HH:mm', { locale: fr })}</span>
                      )}
                      {p.attempts > 0 && <span>Tentatives : {p.attempts}</span>}
                    </div>

                    {(p.status === 'failed' || p.status === 'processing') && p.failure_reason && (
                      <p className="text-xs text-destructive mt-2 flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3" /> {p.failure_reason}
                      </p>
                    )}

                    <div className="flex flex-wrap gap-2 mt-3">
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy === `pdf-${p.id}`}
                        onClick={() => downloadBordereau(p.id, p.reference)}
                        className="flex items-center gap-2"
                      >
                        {busy === `pdf-${p.id}` ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
                        Bordereau
                      </Button>
                      {/* Lot Q : virement au résultat inconnu — la reprise le cherche chez Stripe avant tout nouvel essai. */}
                      {p.status === 'processing' && p.failure_reason && (
                        <Button
                          size="sm"
                          disabled={isBusy}
                          onClick={() => act(p.id, () => api.processPayout(p.id), payoutOutcome('vérifié'))}
                          className="flex items-center gap-2"
                        >
                          {isBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                          Vérifier le virement
                        </Button>
                      )}
                      {(p.status === 'pending' || p.status === 'failed') && (
                        <>
                          {p.status === 'pending' && (
                          <Button
                            size="sm"
                            disabled={isBusy}
                            onClick={() => setConfirming({ payout: p, action: 'process' })}
                            className="flex items-center gap-2"
                          >
                            {isBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <PlayCircle className="w-4 h-4" />}
                            Verser
                          </Button>
                        )}
                        {p.status === 'failed' && (
                          <Button
                            size="sm"
                            disabled={isBusy}
                            onClick={() => act(p.id, () => api.retryPayout(p.id), payoutOutcome('versé'))}
                            className="flex items-center gap-2"
                          >
                            {isBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                            Relancer
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={isBusy}
                          onClick={() => setConfirming({ payout: p, action: 'cancel' })}
                          className="flex items-center gap-2"
                        >
                          {isBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <XCircle className="w-4 h-4" />}
                          Annuler
                        </Button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            <ListPager page={page} pageSize={PAYOUTS_PAGE_SIZE} total={total} onPageChange={setPage} />
          </>
        )}
      </CardContent>
    </Card>

    <Dialog open={!!confirming} onOpenChange={(o) => !o && setConfirming(null)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {confirming?.action === 'process' ? 'Verser le reversement' : 'Annuler le lot'}
          </DialogTitle>
          <DialogDescription>
            {confirming?.action === 'process' ? (
              <>
                {formatMoney(confirming?.payout.amount ?? 0)} vont être transférés à{' '}
                {confirming?.payout.owner_profile?.full_name || 'ce propriétaire'} pour le lot{' '}
                {confirming?.payout.reference}.
              </>
            ) : (
              <>
                Le lot {confirming?.payout.reference} sera annulé et ses{' '}
                {confirming?.payout.commission_count} commission(s) redeviendront disponibles pour un
                nouveau regroupement. Aucun virement n'est émis.
              </>
            )}
          </DialogDescription>
          {confirming?.action === 'process' && (
            <p className="text-sm text-destructive">
              Le virement est émis immédiatement et ne peut pas être annulé depuis l'application.
            </p>
          )}
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => setConfirming(null)}>
            Fermer
          </Button>
          <Button
            variant={confirming?.action === 'process' ? 'default' : 'destructive'}
            onClick={confirmAction}
          >
            {confirming?.action === 'process' ? 'Confirmer le versement' : 'Confirmer l’annulation'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    </>
  );
}
