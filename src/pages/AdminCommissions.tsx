import { useEffect, useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { useCommissions } from '@/hooks/useCommissions';
import { Navigate, useNavigate } from 'react-router-dom';
import Navigation from '@/components/Navigation';
import AdminOverstaysCard from '@/components/AdminOverstaysCard';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { Loader2, DollarSign, TrendingUp, Clock, AlertTriangle } from 'lucide-react';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import { formatMoney } from '@/lib/money';
import { commissionStatus } from '@/lib/commissionStatus';
import ListPager from '@/components/ListPager';
import { ErrorState } from '@/components/shared/States';
import type { CommissionDTO } from '@/lib/apiTypes';

export default function AdminCommissions() {
  const { user, userRole, loading: authLoading } = useAuth();
  const {
    commissions,
    totals,
    counts,
    total,
    page,
    setPage,
    pageSize,
    settings,
    settingsError,
    history,
    historyError,
    loading,
    error,
    updateSettings,
    cancelScheduled,
    refund,
    loadHistory,
    refetch,
  } = useCommissions('admin');
  const { toast } = useToast();
  const navigate = useNavigate();
  const [newRate, setNewRate] = useState('');
  const [newFee, setNewFee] = useState('');
  const [reason, setNewReason] = useState('');
  const [savingRate, setSavingRate] = useState(false);
  const [refunding, setRefunding] = useState<CommissionDTO | null>(null);
  const [refundReason, setRefundReason] = useState('');
  const [refundBusy, setRefundBusy] = useState(false);

  const userId = user?.id;
  useEffect(() => {
    if (userId && userRole === 'admin') loadHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, userRole]);

  // Lot C : calculés en base sur toutes les commissions, pas sur la page affichée.
  // Même définition que /admin/stats, /admin/reports et /admin/payouts.
  const totalPlatform = totals?.platform_revenue ?? 0;
  const refundedCount = counts?.refunded ?? 0;
  const paidCount = counts?.paid ?? 0;
  const pendingCount = counts?.pending ?? 0;

  if (authLoading || loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }

  if (!user || userRole !== 'admin') {
    return <Navigate to="/" replace />;
  }

  const currentRate = settings ? settings.commission_rate * 100 : null;
  const currentFee = settings ? Number(settings.fixed_fee) : 0;

  /**
   * `parseFloat('')` vaut `NaN`, et l'ancienne garde `rate >= 0 && rate <= 1`
   * était donc fausse dès que le champ taux était vide : le bouton restait
   * actif, le clic ne faisait rien, et aucun message n'expliquait pourquoi.
   */
  const submitRate = async () => {
    const rate = newRate.trim() === '' ? currentRate : parseFloat(newRate);
    const fee = newFee.trim() === '' ? currentFee : parseFloat(newFee);

    if (rate == null || !Number.isFinite(rate) || rate < 0 || rate > 100) {
      toast({
        variant: 'destructive',
        title: 'Taux invalide',
        description: 'Le taux doit être un pourcentage compris entre 0 et 100.',
      });
      return;
    }
    if (!Number.isFinite(fee) || fee < 0) {
      toast({
        variant: 'destructive',
        title: 'Frais fixe invalide',
        description: 'Le frais fixe doit être un montant positif ou nul.',
      });
      return;
    }
    if (reason.trim().length < 3) {
      toast({
        variant: 'destructive',
        title: 'Justification requise',
        description: 'Expliquez ce changement : il est conservé dans l’historique et au journal d’audit.',
      });
      return;
    }

    setSavingRate(true);
    try {
      // Lot O : la saisie n'est vidée qu'une fois la version enregistrée.
      if (!(await updateSettings(rate / 100, fee, reason.trim()))) return;
      setNewRate('');
      setNewFee('');
      setNewReason('');
    } finally {
      setSavingRate(false);
    }
  };

  const submitRefund = async () => {
    if (!refunding) return;
    if (refundReason.trim().length < 3) {
      toast({
        variant: 'destructive',
        title: 'Motif requis',
        description: 'Le motif est conservé au journal d’audit.',
      });
      return;
    }
    setRefundBusy(true);
    try {
      // Un refus laisse la boîte ouverte, motif conservé ; le hook recharge déjà la liste.
      if (!(await refund(refunding.reservation_id, refundReason.trim()))) return;
      setRefunding(null);
      setRefundReason('');
    } finally {
      setRefundBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="admin" />
      <main id="contenu" className="container mx-auto px-4 py-8">
        <div className="mb-8">
          <h1 className="text-4xl font-bold mb-2">Commissions</h1>
          <p className="text-muted-foreground">
            Fixez le taux de la plateforme et suivez les commissions générées.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Recette plateforme</CardTitle>
              <DollarSign className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{formatMoney(totalPlatform)}</div>
              <p className="text-xs text-muted-foreground mt-1">
                {refundedCount > 0
                  ? `${refundedCount} commission${refundedCount > 1 ? 's' : ''} remboursée${refundedCount > 1 ? 's' : ''} exclue${refundedCount > 1 ? 's' : ''}`
                  : 'Remboursements exclus'}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Commissions payées</CardTitle>
              <TrendingUp className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{paidCount}</div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">En attente</CardTitle>
              <Clock className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{pendingCount}</div>
            </CardContent>
          </Card>
        </div>

        <AdminOverstaysCard />

        <Card className="mb-8">
          <CardHeader>
            <CardTitle>Taux de commission</CardTitle>
            <CardDescription>
              {/* Un échec de chargement affichait « — % », indiscernable d'un
                  taux jamais configuré. */}
              {settingsError
                ? `Taux actuel indisponible : ${settingsError}`
                : `Taux actuel : ${currentRate != null ? currentRate.toFixed(1) : '—'} % + frais fixe ${formatMoney(currentFee)} par réservation.`}{' '} Un changement ne s'applique qu'aux
              réservations à venir : les commissions déjà émises gardent leur taux. Une hausse est
              annoncée aux hôtes et ne prend effet que 15 jours plus tard ; une baisse s'applique tout de suite.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {settings?.scheduled && (
              <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-bike-orange/30 bg-bike-orange/5 p-3 text-sm">
                <span>
                  Hausse programmée : {(settings.scheduled.commission_rate * 100).toFixed(1)} % +{' '}
                  {formatMoney(settings.scheduled.fixed_fee)}
                  {settings.scheduled.effective_from
                    ? ` à partir du ${format(new Date(settings.scheduled.effective_from), 'd MMM yyyy', { locale: fr })}`
                    : ''}
                  .
                </span>
                <Button size="sm" variant="outline" onClick={() => cancelScheduled(settings.scheduled!.id)}>
                  Retirer cette hausse
                </Button>
              </div>
            )}
            <div className="flex flex-wrap gap-4 items-end">
              <div className="flex-1 min-w-[140px]">
                <Label htmlFor="rate">Nouveau taux (%)</Label>
                <Input
                  id="rate"
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  value={newRate}
                  onChange={(e) => setNewRate(e.target.value)}
                  placeholder={currentRate != null ? currentRate.toFixed(1) : 'Ex : 15'}
                />
              </div>
              <div className="flex-1 min-w-[140px]">
                <Label htmlFor="fee">Frais fixe (€)</Label>
                <Input
                  id="fee"
                  type="number"
                  min="0"
                  step="0.01"
                  value={newFee}
                  onChange={(e) => setNewFee(e.target.value)}
                  placeholder={currentFee.toFixed(2)}
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="rate-reason">Justification</Label>
              <Textarea
                id="rate-reason"
                rows={2}
                value={reason}
                onChange={(e) => setNewReason(e.target.value)}
                placeholder="Pourquoi ce changement ? Conservé dans l'historique et au journal d'audit."
              />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button onClick={submitRate} disabled={savingRate}>
                {savingRate && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                Publier une nouvelle version
              </Button>
              <p className="text-xs text-muted-foreground">
                Un champ laissé vide conserve la valeur actuelle.
              </p>
            </div>

            {historyError && (
              <ErrorState
                title="Historique des taux indisponible"
                message={historyError}
                onRetry={loadHistory}
                className="py-6"
              />
            )}
            {!historyError && history.length > 0 && (
              <div className="pt-2">
                <p className="text-sm font-medium mb-2">Historique des taux</p>
                <ul className="space-y-1 text-sm text-muted-foreground">
                  {history.map((h) => (
                    <li key={h.id} className="flex items-start gap-2">
                      {h.is_active && <Badge className="h-5 shrink-0">actif</Badge>}
                      {h.status === 'scheduled' && <Badge variant="secondary" className="h-5 shrink-0">programmée</Badge>}
                      {h.status === 'cancelled' && <Badge variant="outline" className="h-5 shrink-0">retirée</Badge>}
                      <span>
                        {(h.commission_rate * 100).toFixed(1)} % + {formatMoney(h.fixed_fee)}
                        {h.effective_from ?? h.created_at
                          ? ` — ${format(new Date((h.effective_from ?? h.created_at)!), 'd MMM yyyy', { locale: fr })}`
                          : ''}
                        {h.description ? ` · ${h.description}` : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Commissions ({total})</CardTitle>
            <CardDescription>Historique de toutes les commissions générées.</CardDescription>
          </CardHeader>
          <CardContent>
            {error ? (
              <div className="text-center py-8 space-y-3">
                {/* Sans cette distinction, un échec réseau s'affichait
                    « Aucune commission enregistrée ». */}
                <p className="text-muted-foreground">{error}</p>
                <Button variant="outline" onClick={refetch}>
                  Réessayer
                </Button>
              </div>
            ) : commissions.length === 0 ? (
              <p className="text-muted-foreground text-center py-8">Aucune commission enregistrée.</p>
            ) : (
              <div className="space-y-4">
                {commissions.map((commission) => {
                  const s = commissionStatus(commission.status);
                  return (
                    <div key={commission.id} className="border rounded-lg p-4">
                      <div className="flex flex-wrap justify-between items-start gap-3 mb-2">
                        <div className="min-w-0">
                          <p className="font-semibold">
                            {commission.owner_profile?.full_name || 'Propriétaire'}
                          </p>
                          <p className="text-sm text-muted-foreground break-all">
                            {commission.owner_profile?.email}
                          </p>
                          <p className="text-xs text-muted-foreground mt-1">
                            {commission.reservations?.concierge_services?.name ?? 'Conciergerie'} ·
                            {commission.kind === 'overstay' ? 'dépassement de la ' : ''}réservation #{commission.reservation_id.slice(0, 8)} ·{' '}
                            {format(new Date(commission.created_at), 'd MMM yyyy', { locale: fr })}
                          </p>
                        </div>
                        <Badge variant={s.variant}>{s.label}</Badge>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-sm mt-4">
                        <div>
                          <p className="text-muted-foreground">Commission plateforme</p>
                          <p className="font-semibold">{formatMoney(commission.platform_amount)}</p>
                        </div>
                        <div>
                          <p className="text-muted-foreground">Net propriétaire</p>
                          <p className="font-semibold">
                            {formatMoney(commission.owner_payout_amount)}
                          </p>
                        </div>
                        <div>
                          <p className="text-muted-foreground">Taux appliqué</p>
                          <p className="font-semibold">
                            {(commission.commission_rate * 100).toFixed(1)} %
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 mt-4">
                        {/* Le versement passe exclusivement par les lots : le bouton
                            « Marquer comme payé » basculait le statut sans émettre
                            le moindre virement. */}
                        {commission.payout_reference ? (
                          <span className="text-xs text-muted-foreground font-mono">
                            Lot {commission.payout_reference}
                          </span>
                        ) : (
                          commission.status === 'pending' && (
                            <span className="text-xs text-muted-foreground">
                              Pas encore regroupée
                            </span>
                          )
                        )}
                        {commission.status === 'pending' && (
                          <>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => navigate('/admin/payouts')}
                            >
                              Reverser
                            </Button>
                            {/* Ce bouton rembourse la réservation : il n'a pas sa place sur la
                                ligne de son dépassement, vente distincte. */}
                            {/* Lot U : une période de pass ne se rembourse pas (409 du serveur) —
                                le pass se résilie. */}
                            {commission.kind !== 'overstay' && !commission.reservations?.pass_id && (
                              <Button
                                variant="destructive"
                                size="sm"
                                onClick={() => setRefunding(commission)}
                              >
                                Rembourser
                              </Button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
                <ListPager page={page} pageSize={pageSize} total={total} onPageChange={setPage} />
              </div>
            )}
          </CardContent>
        </Card>
      </main>

      <Dialog
        open={!!refunding}
        onOpenChange={(o) => {
          if (!o) {
            setRefunding(null);
            setRefundReason('');
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rembourser la réservation</DialogTitle>
            <DialogDescription>
              {/* Lot U : ce qui reste acquis (montants de la commission, réduits par un
                  remboursement partiel), jamais le montant initial de la réservation. */}
              Ce qui reste payé sur la réservation —{' '}
              {formatMoney(refunding ? refunding.platform_amount + refunding.owner_payout_amount : 0)} — sera
              remboursé au cycliste et la commission de {formatMoney(refunding?.platform_amount ?? 0)} inversée.
              Une réservation à venir est annulée ; un dépôt en cours le reste.
            </DialogDescription>
            <p className="flex items-start gap-2 text-sm text-destructive">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
              Le remboursement Stripe est émis immédiatement et ne peut pas être annulé depuis
              l'application.
            </p>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="refund-reason">Motif</Label>
            <Textarea
              id="refund-reason"
              rows={3}
              value={refundReason}
              onChange={(e) => setRefundReason(e.target.value)}
              placeholder="Geste commercial, incident constaté…"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRefunding(null)}>
              Annuler
            </Button>
            <Button variant="destructive" onClick={submitRefund} disabled={refundBusy}>
              {refundBusy && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              Confirmer le remboursement
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
