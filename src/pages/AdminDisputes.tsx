import { useEffect, useState, useCallback } from 'react';
import { Navigate } from 'react-router-dom';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';
import { api, ApiError } from '@/lib/api';
import { AlertTriangle, Loader2, Check, X } from 'lucide-react';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import { formatMoney } from '@/lib/money';
import type { DisputeDTO } from '@/lib/apiTypes';
import ListPager from '@/components/ListPager';
import NoShowPhotoButton from '@/components/NoShowPhotoButton';
import { useStaleGuard } from '@/hooks/useStaleGuard';

const PAGE_SIZE = 20;
type Tab = 'open' | 'closed';

const STATUS: Record<string, { label: string; variant: 'destructive' | 'default' | 'secondary' }> = {
  open: { label: 'Ouvert', variant: 'destructive' },
  resolved: { label: 'Résolu', variant: 'default' },
  rejected: { label: 'Rejeté', variant: 'secondary' },
};

/** Repli si le serveur introduit un statut que cette page ne connaît pas encore. */
const statusOf = (status: string) => STATUS[status] ?? { label: status, variant: 'secondary' as const };

/**
 * Le serveur n'accepte un remboursement que sur une réservation intégralement
 * payée (disputes.ts). Un litige reste pourtant ouvrable après un remboursement
 * partiel : sans ce contrôle, l'admin cliquait et recevait un 400.
 */
function refundBlockedReason(d: DisputeDTO): string | null {
  const status = d.reservations?.payment_status;
  if (!status || status === 'paid') return null;
  if (status === 'partially_refunded') {
    return 'Cette réservation a déjà été partiellement remboursée : seul le rejet est possible ici.';
  }
  if (status === 'refunded') return 'Cette réservation a déjà été intégralement remboursée.';
  return "Cette réservation n'est pas dans un état remboursable.";
}

export default function AdminDisputes() {
  const { user, userRole, loading: authLoading } = useAuth();
  const { toast } = useToast();
  const [disputes, setDisputes] = useState<DisputeDTO[]>([]);
  // Paginé côté serveur : les litiges traités s'accumulent sans fin.
  const [tab, setTab] = useState<Tab>('open');
  const [page, setPage] = useState(0);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState({ open: 0, closed: 0 });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [active, setActive] = useState<DisputeDTO | null>(null); // dispute being resolved
  const [refund, setRefund] = useState('');
  const [resolution, setResolution] = useState('');
  // Le rejet est irréversible — aucune route ne rouvre un litige tranché.
  const [rejecting, setRejecting] = useState<DisputeDTO | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const beginLoad = useStaleGuard();
  const load = useCallback(async () => {
    const stale = beginLoad();
    setLoadError(null);
    try {
      const res = await api.listDisputes('admin', { status: tab, limit: PAGE_SIZE, offset: page * PAGE_SIZE });
      // L'onglet ou la page quittés ne remplacent pas la liste affichée.
      if (stale()) return;
      // Page vidée (dernier litige de la page tranché) : revenir à la précédente.
      if (res.disputes.length === 0 && page > 0 && res.total > 0) {
        setPage(Math.max(0, Math.ceil(res.total / PAGE_SIZE) - 1));
        return;
      }
      setDisputes(res.disputes);
      setTotal(res.total);
      setCounts(res.counts);
    } catch (error) {
      if (stale()) return;
      // Sans cette distinction, un échec s'affichait comme « Aucun litige ».
      setLoadError(
        error instanceof ApiError ? error.message : 'Impossible de charger les litiges.',
      );
    } finally {
      if (!stale()) setLoading(false);
    }
  }, [tab, page, beginLoad]);

  // Dépendre de l'identifiant, pas de l'objet `user`.
  const userId = user?.id;
  useEffect(() => {
    if (userId && userRole === 'admin') load();
  }, [userId, userRole, load]);

  if (authLoading || (loading && userRole === 'admin')) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }
  if (!user || userRole !== 'admin') return <Navigate to="/" replace />;

  const openResolve = (d: DisputeDTO) => {
    setActive(d);
    setRefund(d.reservations?.total_amount != null ? String(d.reservations.total_amount) : '');
    setResolution('');
  };

  const submitResolve = async () => {
    if (!active) return;
    const amount = Number(refund);
    const paid = Number(active.reservations?.total_amount ?? 0);
    if (!(amount > 0)) {
      toast({ variant: 'destructive', title: 'Montant invalide', description: 'Saisissez un remboursement supérieur à 0.' });
      return;
    }
    // Le serveur plafonne au montant payé : autant le dire avant d'appeler.
    if (paid > 0 && amount > paid) {
      toast({
        variant: 'destructive',
        title: 'Montant trop élevé',
        description: `Le remboursement ne peut pas dépasser le montant payé (${formatMoney(paid)}).`,
      });
      return;
    }
    setBusy(active.id);
    try {
      await api.resolveDispute(active.id, { refund_amount: amount, resolution: resolution || undefined });
      toast({ title: 'Litige résolu', description: `Remboursement de ${formatMoney(amount)} émis.` });
      setActive(null);
      await load();
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Erreur',
        description: error instanceof ApiError ? error.message : 'Résolution impossible',
      });
    } finally {
      setBusy(null);
    }
  };

  const submitReject = async () => {
    if (!rejecting) return;
    const reason = rejectReason.trim();
    if (reason.length < 5) {
      toast({
        variant: 'destructive',
        title: 'Motif requis',
        description: 'Expliquez le refus en quelques mots : le cycliste le verra.',
      });
      return;
    }
    setBusy(rejecting.id);
    try {
      // Le motif est transmis au serveur, consigné au journal d'audit et
      // affiché au cycliste : le rejet ne part plus muet.
      await api.rejectDispute(rejecting.id, reason);
      toast({ title: 'Litige rejeté', description: 'Le motif a été transmis au cycliste.' });
      setRejecting(null);
      setRejectReason('');
      await load();
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Erreur',
        description: error instanceof ApiError ? error.message : 'Rejet impossible',
      });
    } finally {
      setBusy(null);
    }
  };

  const switchTab = (value: string) => {
    setTab(value === 'closed' ? 'closed' : 'open');
    setPage(0);
  };
  const errorBlock = (
    <div className="text-center py-8 space-y-3">
      <p className="text-muted-foreground">{loadError}</p>
      <Button variant="outline" onClick={load}>Réessayer</Button>
    </div>
  );
  const pager = <ListPager page={page} pageSize={PAGE_SIZE} total={total} onPageChange={setPage} />;

  const DisputeCard = ({ d }: { d: DisputeDTO }) => {
    const s = statusOf(d.status);
    const blocked = refundBlockedReason(d);
    const isBusy = busy === d.id;
    return (
      <div className="border rounded-lg p-4">
        <div className="flex flex-wrap justify-between items-start gap-3 mb-2">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="font-mono text-sm">#{d.reservation_id.slice(0, 8)}</span>
              <Badge variant={s.variant}>{s.label}</Badge>
            </div>
            <p className="text-sm font-medium">{d.cyclist_profile?.full_name || 'Cycliste'}</p>
            <p className="text-xs text-muted-foreground">{d.cyclist_profile?.email}</p>
            {d.reservations?.concierge_services?.name && (
              <p className="text-xs text-muted-foreground">{d.reservations.concierge_services.name}</p>
            )}
          </div>
          {d.reservations?.total_amount != null && (
            <div className="text-right">
              <p className="text-lg font-bold">{formatMoney(d.reservations.total_amount)}</p>
              <p className="text-xs text-muted-foreground">montant payé</p>
            </div>
          )}
        </div>

        <p className="text-sm mt-1">{d.reason}</p>
        <p className="text-xs text-muted-foreground mt-2">
          Ouvert le {format(new Date(d.created_at), 'dd MMM yyyy à HH:mm', { locale: fr })}
        </p>
        {/* Décision 2 : photo privée du constat de non-présentation, pour trancher. */}
        {d.reservations?.no_show_photo && (
          <div className="mt-2">
            <NoShowPhotoButton
              reservationId={d.reservation_id}
              label={d.cyclist_profile?.full_name || `#${d.reservation_id.slice(0, 8)}`}
            />
          </div>
        )}

        {d.status !== 'open' && (
          <div className="text-sm mt-2">
            {d.resolution && <p><span className="text-muted-foreground">Décision : </span>{d.resolution}</p>}
            {d.status === 'resolved' && d.refund_amount != null && (
              <p className="text-bike-green">Remboursé : {formatMoney(d.refund_amount)}</p>
            )}
          </div>
        )}

        {d.status === 'open' && (
          <>
            {blocked && <p className="text-xs text-muted-foreground mt-3">{blocked}</p>}
            <div className="flex gap-2 mt-3">
              <Button
                size="sm"
                disabled={isBusy || blocked !== null}
                title={blocked ?? undefined}
                onClick={() => openResolve(d)}
                className="flex items-center gap-2"
              >
                {isBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Rembourser
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={isBusy}
                onClick={() => {
                  setRejecting(d);
                  setRejectReason('');
                }}
                className="flex items-center gap-2"
              >
                <X className="w-4 h-4" /> Rejeter
              </Button>
            </div>
          </>
        )}
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="admin" />
      <main id="contenu" className="container mx-auto px-4 py-8">
        <div className="mb-8 flex items-center gap-3">
          <AlertTriangle className="w-7 h-7 text-bike-orange" />
          <div>
            <h1 className="text-4xl font-bold">Litiges</h1>
            <p className="text-muted-foreground">Arbitrez les réservations contestées</p>
          </div>
        </div>

        <Tabs value={tab} onValueChange={switchTab} className="space-y-4">
          <TabsList>
            <TabsTrigger value="open">Ouverts ({counts.open})</TabsTrigger>
            <TabsTrigger value="closed">Traités ({counts.closed})</TabsTrigger>
          </TabsList>

          <TabsContent value="open" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>Litiges ouverts</CardTitle>
                <CardDescription>Chaque litige peut être remboursé (total/partiel) ou rejeté.</CardDescription>
              </CardHeader>
              <CardContent>
                {loadError ? (
                  errorBlock
                ) : disputes.length === 0 ? (
                  <p className="text-center py-8 text-muted-foreground">Aucun litige en attente.</p>
                ) : (
                  <div className="space-y-3">
                    {disputes.map((d) => <DisputeCard key={d.id} d={d} />)}
                    {pager}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="closed" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>Litiges traités</CardTitle>
              </CardHeader>
              <CardContent>
                {loadError ? (
                  errorBlock
                ) : disputes.length === 0 ? (
                  <p className="text-center py-8 text-muted-foreground">Aucun litige traité.</p>
                ) : (
                  <div className="space-y-3">
                    {disputes.map((d) => <DisputeCard key={d.id} d={d} />)}
                    {pager}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </main>

      <Dialog
        open={!!rejecting}
        onOpenChange={(o) => {
          if (!o) {
            setRejecting(null);
            setRejectReason('');
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rejeter le litige</DialogTitle>
            <DialogDescription>
              Réservation #{rejecting?.reservation_id.slice(0, 8)} — aucun remboursement ne sera
              émis. Le motif sera affiché au cycliste et consigné au journal d'audit.
            </DialogDescription>
            <p className="text-sm text-destructive">
              Un litige rejeté ne peut pas être rouvert.
            </p>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="reject-reason">Motif du refus</Label>
            <Textarea
              id="reject-reason"
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Expliquez la décision au cycliste…"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejecting(null)}>Annuler</Button>
            <Button variant="destructive" onClick={submitReject} disabled={busy === rejecting?.id}>
              {busy === rejecting?.id && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              Confirmer le rejet
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!active} onOpenChange={(o) => !o && setActive(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rembourser le litige</DialogTitle>
            <DialogDescription>
              Réservation #{active?.reservation_id.slice(0, 8)} — montant payé{' '}
              {active?.reservations?.total_amount != null ? formatMoney(active.reservations.total_amount) : '—'}.
              Le remboursement est prélevé d'abord sur la part du propriétaire.
            </DialogDescription>
            <p className="text-sm text-destructive">
              Le remboursement Stripe est émis immédiatement et ne peut pas être annulé depuis
              l'application.
            </p>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="refund">Montant à rembourser (€)</Label>
              <Input
                id="refund"
                type="number"
                min="0.01"
                max={active?.reservations?.total_amount ?? undefined}
                step="0.5"
                value={refund}
                onChange={(e) => setRefund(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="res-note">Décision (optionnel)</Label>
              <Textarea id="res-note" value={resolution} onChange={(e) => setResolution(e.target.value)} rows={3} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setActive(null)}>Annuler</Button>
            <Button onClick={submitResolve} disabled={busy === active?.id}>
              {busy === active?.id && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              Confirmer le remboursement
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
