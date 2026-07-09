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

interface Dispute {
  id: string;
  reservation_id: string;
  cyclist_id: string;
  reason: string;
  status: 'open' | 'resolved' | 'rejected';
  resolution: string | null;
  refund_amount: number | null;
  created_at: string;
  resolved_at: string | null;
  cyclist_profile?: { full_name: string | null; email: string | null };
  reservations?: { total_amount: number; concierge_services?: { name: string } };
}

const STATUS: Record<Dispute['status'], { label: string; variant: 'destructive' | 'default' | 'secondary' }> = {
  open: { label: 'Ouvert', variant: 'destructive' },
  resolved: { label: 'Résolu', variant: 'default' },
  rejected: { label: 'Rejeté', variant: 'secondary' },
};

export default function AdminDisputes() {
  const { user, userRole, loading: authLoading } = useAuth();
  const { toast } = useToast();
  const [disputes, setDisputes] = useState<Dispute[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [active, setActive] = useState<Dispute | null>(null); // dispute being resolved
  const [refund, setRefund] = useState('');
  const [resolution, setResolution] = useState('');

  const load = useCallback(async () => {
    try {
      const data = await api.listDisputes('admin');
      setDisputes(data as Dispute[]);
    } catch {
      toast({ variant: 'destructive', title: 'Erreur', description: 'Impossible de charger les litiges' });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    if (user && userRole === 'admin') load();
  }, [user, userRole, load]);

  if (authLoading || (loading && userRole === 'admin')) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }
  if (!user || userRole !== 'admin') return <Navigate to="/" replace />;

  const openResolve = (d: Dispute) => {
    setActive(d);
    setRefund(d.reservations?.total_amount != null ? String(d.reservations.total_amount) : '');
    setResolution('');
  };

  const submitResolve = async () => {
    if (!active) return;
    const amount = Number(refund);
    if (!(amount > 0)) {
      toast({ variant: 'destructive', title: 'Montant invalide', description: 'Saisissez un remboursement supérieur à 0.' });
      return;
    }
    setBusy(active.id);
    try {
      await api.resolveDispute(active.id, { refund_amount: amount, resolution: resolution || undefined });
      toast({ title: 'Litige résolu', description: `Remboursement de ${amount.toFixed(2)} € émis.` });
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

  const reject = async (d: Dispute) => {
    setBusy(d.id);
    try {
      await api.rejectDispute(d.id);
      toast({ title: 'Litige rejeté' });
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

  const open = disputes.filter((d) => d.status === 'open');
  const closed = disputes.filter((d) => d.status !== 'open');

  const DisputeCard = ({ d }: { d: Dispute }) => {
    const s = STATUS[d.status];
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
              <p className="text-lg font-bold">{Number(d.reservations.total_amount).toFixed(2)} €</p>
              <p className="text-xs text-muted-foreground">montant payé</p>
            </div>
          )}
        </div>

        <p className="text-sm mt-1">{d.reason}</p>
        <p className="text-xs text-muted-foreground mt-2">
          Ouvert le {format(new Date(d.created_at), 'dd MMM yyyy à HH:mm', { locale: fr })}
        </p>

        {d.status !== 'open' && (
          <div className="text-sm mt-2">
            {d.resolution && <p><span className="text-muted-foreground">Décision : </span>{d.resolution}</p>}
            {d.status === 'resolved' && d.refund_amount != null && (
              <p className="text-bike-green">Remboursé : {Number(d.refund_amount).toFixed(2)} €</p>
            )}
          </div>
        )}

        {d.status === 'open' && (
          <div className="flex gap-2 mt-3">
            <Button size="sm" disabled={isBusy} onClick={() => openResolve(d)} className="flex items-center gap-2">
              <Check className="w-4 h-4" /> Rembourser
            </Button>
            <Button size="sm" variant="outline" disabled={isBusy} onClick={() => reject(d)} className="flex items-center gap-2">
              {isBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <X className="w-4 h-4" />} Rejeter
            </Button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="admin" />
      <div className="container mx-auto px-4 py-8">
        <div className="mb-8 flex items-center gap-3">
          <AlertTriangle className="w-7 h-7 text-bike-orange" />
          <div>
            <h1 className="text-4xl font-bold">Litiges</h1>
            <p className="text-muted-foreground">Arbitrez les réservations contestées</p>
          </div>
        </div>

        <Tabs defaultValue="open" className="space-y-4">
          <TabsList>
            <TabsTrigger value="open">Ouverts ({open.length})</TabsTrigger>
            <TabsTrigger value="closed">Traités ({closed.length})</TabsTrigger>
          </TabsList>

          <TabsContent value="open" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>Litiges ouverts</CardTitle>
                <CardDescription>Chaque litige peut être remboursé (total/partiel) ou rejeté.</CardDescription>
              </CardHeader>
              <CardContent>
                {open.length === 0 ? (
                  <p className="text-center py-8 text-muted-foreground">Aucun litige en attente.</p>
                ) : (
                  <div className="space-y-3">
                    {open.map((d) => <DisputeCard key={d.id} d={d} />)}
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
                {closed.length === 0 ? (
                  <p className="text-center py-8 text-muted-foreground">Aucun litige traité.</p>
                ) : (
                  <div className="space-y-3">
                    {closed.map((d) => <DisputeCard key={d.id} d={d} />)}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>

      <Dialog open={!!active} onOpenChange={(o) => !o && setActive(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rembourser le litige</DialogTitle>
            <DialogDescription>
              Réservation #{active?.reservation_id.slice(0, 8)} — montant payé{' '}
              {active?.reservations?.total_amount != null ? `${Number(active.reservations.total_amount).toFixed(2)} €` : '—'}.
              Le remboursement est prélevé d'abord sur la part du propriétaire.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="refund">Montant à rembourser (€)</Label>
              <Input
                id="refund"
                type="number"
                min="0"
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
