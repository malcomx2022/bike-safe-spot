import { useCallback, useEffect, useState } from 'react';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import { Loader2, Timer } from 'lucide-react';
import { api } from '@/lib/api';
import type { ReservationDTO } from '@/lib/apiTypes';
import { formatMoney } from '@/lib/money';
import { useToast } from '@/hooks/use-toast';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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

type Action = { kind: 'refund' | 'waive'; reservation: ReservationDTO };

const REMINDER_LABEL = ['Aucune relance', '1 relance envoyée', 'Mise en demeure envoyée'];

const who = (r: ReservationDTO) => r.profiles?.full_name || r.profiles?.email || 'Cycliste';
const site = (r: ReservationDTO) => r.concierge_services?.name ?? 'Site';
const day = (iso?: string | null) => (iso ? format(new Date(iso), 'dd MMM yyyy', { locale: fr }) : '—');

/**
 * Suivi admin des dépassements (P1-8) : impayés, avec les relances automatiques déjà
 * parties (3 et 10 jours après le check-out) et l'abandon ; encaissés, avec le
 * remboursement total ou partiel. Le serveur reste seul juge des montants.
 */
export default function AdminOverstaysCard() {
  const { toast } = useToast();
  const [pending, setPending] = useState<ReservationDTO[]>([]);
  const [pendingTotal, setPendingTotal] = useState(0);
  // Lot O : compteurs calculés en base (`count`), jamais la longueur de la liste plafonnée.
  const [pendingCount, setPendingCount] = useState(0);
  const [collected, setCollected] = useState<ReservationDTO[]>([]);
  const [collectedCount, setCollectedCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [due, paid, partial] = await Promise.all([
        api.listOverstays('pending'),
        api.listOverstays('paid'),
        api.listOverstays('partially_refunded'),
      ]);
      setPending(due.overstays);
      setPendingTotal(due.amount);
      setPendingCount(due.count);
      setCollected([...partial.overstays, ...paid.overstays]);
      setCollectedCount(partial.count + paid.count);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Impossible de charger les dépassements.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const open = (kind: Action['kind'], reservation: ReservationDTO) => {
    setAction({ kind, reservation });
    setAmount('');
    setReason('');
  };

  const submit = async () => {
    if (!action) return;
    const motive = reason.trim();
    if (motive.length < 3) {
      toast({ title: 'Motif requis', description: 'Indiquez un motif (3 caractères minimum).', variant: 'destructive' });
      return;
    }
    let value: number | undefined;
    if (action.kind === 'refund' && amount.trim() !== '') {
      value = Number(amount.replace(',', '.'));
      if (!Number.isFinite(value) || value <= 0) {
        toast({ title: 'Montant invalide', description: 'Saisissez un montant positif, ou laissez vide.', variant: 'destructive' });
        return;
      }
    }
    setBusy(true);
    try {
      if (action.kind === 'refund') {
        const res = await api.refundOverstay(action.reservation.id, { amount: value, reason: motive });
        toast({ title: 'Dépassement remboursé', description: `${formatMoney(res.refund_amount)} remboursé(s) au cycliste.` });
      } else {
        await api.waiveOverstay(action.reservation.id, motive);
        toast({ title: 'Dépassement abandonné', description: 'Le cycliste en est informé.' });
      }
      setAction(null);
      await load();
    } catch (e) {
      toast({ title: 'Action refusée', description: e instanceof Error ? e.message : 'Erreur', variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="mb-8">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Timer className="w-5 h-5" /> Dépassements
        </CardTitle>
        <CardDescription>
          Un dépassement impayé est relancé automatiquement 3 puis 10 jours après le check-out ; le vélo
          n'est jamais retenu. Un dépassement encaissé peut être remboursé en tout ou partie.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {loading ? (
          <Loader2 className="w-5 h-5 animate-spin" aria-label="Chargement" />
        ) : error ? (
          <div className="space-y-2" role="alert">
            <p className="text-sm text-destructive">{error}</p>
            <Button variant="outline" size="sm" onClick={() => load()}>
              Réessayer
            </Button>
          </div>
        ) : (
          <Tabs defaultValue="pending">
            <TabsList>
              <TabsTrigger value="pending">Impayés ({pendingCount})</TabsTrigger>
              <TabsTrigger value="collected">Encaissés ({collectedCount})</TabsTrigger>
            </TabsList>
            <TabsContent value="pending" className="space-y-3">
              {pending.length === 0 ? (
                <p className="text-sm text-muted-foreground">Aucun dépassement impayé.</p>
              ) : (
                <>
                  <p className="text-sm text-muted-foreground">Total dû : {formatMoney(pendingTotal)}</p>
                  {pendingCount > pending.length && (
                    <p className="text-xs text-muted-foreground">
                      {pending.length} affichés sur {pendingCount}, les plus anciens d'abord.
                    </p>
                  )}
                  {pending.map((r) => (
                    <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 border rounded-md p-3">
                      <div className="text-sm">
                        <p className="font-medium">
                          {site(r)} · {who(r)}
                        </p>
                        <p className="text-muted-foreground">
                          {formatMoney(r.overstay_amount ?? 0)} — dû depuis le {day(r.overstay_due_at)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge variant={(r.overstay_reminders ?? 0) >= 2 ? 'destructive' : 'secondary'}>
                          {REMINDER_LABEL[Math.min(r.overstay_reminders ?? 0, 2)]}
                        </Badge>
                        {r.overstay_restricted && <Badge variant="outline">Compte restreint</Badge>}
                        {r.manual_follow_up && (
                          <Badge variant="outline" title="50 € ou plus après mise en demeure : relance et proposition de paiement à faire à la main">
                            Suivi manuel
                          </Badge>
                        )}
                        <Button size="sm" variant="outline" onClick={() => open('waive', r)}>
                          Abandonner
                        </Button>
                      </div>
                    </div>
                  ))}
                </>
              )}
            </TabsContent>
            <TabsContent value="collected" className="space-y-3">
              {collected.length === 0 ? (
                <p className="text-sm text-muted-foreground">Aucun dépassement encaissé à rembourser.</p>
              ) : (
                <>
                {collectedCount > collected.length && (
                  <p className="text-xs text-muted-foreground">
                    {collected.length} affichés sur {collectedCount}, les plus récents d'abord.
                  </p>
                )}
                {collected.map((r) => (
                  <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 border rounded-md p-3">
                    <div className="text-sm">
                      <p className="font-medium">
                        {site(r)} · {who(r)}
                      </p>
                      <p className="text-muted-foreground">
                        {formatMoney(r.overstay_amount ?? 0)} réglé le {day(r.overstay_paid_at)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {r.overstay_status === 'partially_refunded' && <Badge variant="secondary">Remboursé en partie</Badge>}
                      <Button size="sm" variant="outline" onClick={() => open('refund', r)}>
                        Rembourser
                      </Button>
                    </div>
                  </div>
                ))}
                </>
              )}
            </TabsContent>
          </Tabs>
        )}
      </CardContent>

      <Dialog open={action !== null} onOpenChange={(o) => !o && !busy && setAction(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{action?.kind === 'refund' ? 'Rembourser le dépassement' : 'Abandonner le dépassement'}</DialogTitle>
            <DialogDescription>
              {action?.kind === 'refund'
                ? `Remboursé sur le paiement du dépassement (${formatMoney(action.reservation.overstay_amount ?? 0)}), sans toucher à la réservation. La part de l'hôte déjà versée est reprise d'abord.`
                : 'Le montant ne sera plus dû et les relances s’arrêtent. Le cycliste est prévenu.'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {action?.kind === 'refund' && (
              <div className="space-y-1">
                <Label htmlFor="overstay-refund-amount">Montant (€)</Label>
                <Input
                  id="overstay-refund-amount"
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="Vide = tout ce qui reste acquis"
                />
              </div>
            )}
            <div className="space-y-1">
              <Label htmlFor="overstay-action-reason">Motif</Label>
              <Textarea
                id="overstay-action-reason"
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Conservé au journal d'audit."
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAction(null)} disabled={busy}>
              Annuler
            </Button>
            <Button onClick={submit} disabled={busy}>
              {busy && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              Confirmer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
