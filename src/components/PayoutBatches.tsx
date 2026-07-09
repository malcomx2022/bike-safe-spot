import { useEffect, useState, useCallback } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Loader2, PlayCircle, RefreshCw, XCircle, Banknote, CheckCircle, Clock, AlertTriangle, Download, FileText } from 'lucide-react';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import { api, ApiError, saveBlob } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';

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

export default function PayoutBatches() {
  const { toast } = useToast();
  const [payouts, setPayouts] = useState<Payout[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null); // payout id or 'run'

  const load = useCallback(async () => {
    try {
      const data = await api.listPayouts('admin');
      setPayouts(data as Payout[]);
    } catch {
      toast({ variant: 'destructive', title: 'Erreur', description: 'Impossible de charger les reversements' });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  const act = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key);
    try {
      await fn();
      toast({ title: 'Succès', description: ok });
      await load();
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
        const { created } = await api.runPayouts({ auto_process: false });
        toast({
          title: created > 0 ? 'Reversements générés' : 'Rien à générer',
          description:
            created > 0
              ? `${created} lot(s) de reversement créé(s).`
              : 'Aucune commission due à regrouper pour le moment.',
        });
      },
      'Reversements générés',
    );

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="w-6 h-6 animate-spin" />
      </div>
    );
  }

  const pendingTotal = payouts
    .filter((p) => p.status === 'pending' || p.status === 'failed')
    .reduce((s, p) => s + Number(p.amount), 0);

  return (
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
        {payouts.length === 0 ? (
          <div className="text-center py-10 text-muted-foreground">
            <Banknote className="w-12 h-12 mx-auto mb-2 opacity-50" />
            <p>Aucun lot de reversement. Cliquez sur « Générer les reversements » pour regrouper les commissions dues.</p>
          </div>
        ) : (
          <>
            {pendingTotal > 0 && (
              <p className="text-sm text-muted-foreground mb-4">
                Reste à verser : <span className="font-semibold text-foreground">{pendingTotal.toFixed(2)} €</span>
              </p>
            )}
            <div className="space-y-3">
              {payouts.map((p) => {
                const s = STATUS[p.status];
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
                        <p className="text-2xl font-bold text-primary">{Number(p.amount).toFixed(2)} €</p>
                        <p className="text-xs text-muted-foreground">
                          {p.commission_count} commission{p.commission_count > 1 ? 's' : ''}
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

                    {p.status === 'failed' && p.failure_reason && (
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
                      {(p.status === 'pending' || p.status === 'failed') && (
                        <>
                          {p.status === 'pending' && (
                          <Button
                            size="sm"
                            disabled={isBusy}
                            onClick={() => act(p.id, () => api.processPayout(p.id), `Reversement ${p.reference} versé`)}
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
                            onClick={() => act(p.id, () => api.retryPayout(p.id), `Reversement ${p.reference} relancé`)}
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
                          onClick={() => act(p.id, () => api.cancelPayout(p.id), `Reversement ${p.reference} annulé`)}
                          className="flex items-center gap-2"
                        >
                          <XCircle className="w-4 h-4" />
                          Annuler
                        </Button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
