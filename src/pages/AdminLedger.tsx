import { useEffect, useState, useCallback } from 'react';
import { Navigate } from 'react-router-dom';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';
import { api, ApiError, saveBlob } from '@/lib/api';
import { Loader2, Download, BookOpen, CheckCircle2, AlertTriangle } from 'lucide-react';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';

interface Entry {
  id: string;
  occurred_at: string;
  entry_type: string;
  account: string;
  amount: number;
  reference: string;
  description: string;
}

interface Ledger {
  entries: Entry[];
  total: number;
  balances: Record<string, number>;
  reconciled: boolean;
  net_in: number;
  accounted: number;
}

const ACCOUNT_LABELS: Record<string, string> = {
  gmv: 'Volume (GMV)',
  platform_commission: 'Commission plateforme',
  owner_payable: 'Dû aux propriétaires',
  owner_paid: 'Versé aux propriétaires',
  refund: 'Remboursé',
  cancellation_fee: "Frais d'annulation",
};
const TYPE_LABELS: Record<string, string> = {
  payment: 'Paiement',
  payout: 'Versement',
  refund: 'Remboursement',
  cancellation: 'Annulation',
};
const eur = (n: number) => `${Number(n).toFixed(2)} €`;

export default function AdminLedger() {
  const { user, userRole, loading: authLoading } = useAuth();
  const { toast } = useToast();
  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [type, setType] = useState<string>('all');
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(
    async (t: string) => {
      setLoading(true);
      try {
        setLedger(await api.adminLedger({ type: t === 'all' ? undefined : t, limit: 200 }));
      } catch {
        toast({ variant: 'destructive', title: 'Erreur', description: 'Impossible de charger le grand-livre' });
      } finally {
        setLoading(false);
      }
    },
    [toast],
  );

  useEffect(() => {
    if (user && userRole === 'admin') load(type);
  }, [user, userRole, type, load]);

  if (authLoading || (loading && !ledger && userRole === 'admin')) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }
  if (!user || userRole !== 'admin') return <Navigate to="/" replace />;
  if (!ledger) return null;

  const exportCsv = async () => {
    setExporting(true);
    try {
      const blob = await api.exportLedgerCsv({ type: type === 'all' ? undefined : type });
      saveBlob(blob, 'grand-livre.csv');
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Erreur',
        description: error instanceof ApiError ? error.message : 'Export CSV impossible',
      });
    } finally {
      setExporting(false);
    }
  };

  const accounts = ['gmv', 'platform_commission', 'owner_payable', 'owner_paid', 'refund', 'cancellation_fee'];

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="admin" />
      <div className="container mx-auto px-4 py-8">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div className="flex items-center gap-3">
            <BookOpen className="w-7 h-7 text-bike-blue" />
            <div>
              <h1 className="text-4xl font-bold">Grand-livre</h1>
              <p className="text-muted-foreground">Journal comptable de tous les mouvements financiers</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Select value={type} onValueChange={setType}>
              <SelectTrigger className="w-44" aria-label="Type d'événement">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Tous les événements</SelectItem>
                <SelectItem value="payment">Paiements</SelectItem>
                <SelectItem value="payout">Versements</SelectItem>
                <SelectItem value="refund">Remboursements</SelectItem>
                <SelectItem value="cancellation">Annulations</SelectItem>
              </SelectContent>
            </Select>
            <Button variant="outline" onClick={exportCsv} disabled={exporting} className="flex items-center gap-2">
              {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
              Exporter CSV
            </Button>
          </div>
        </div>

        {/* Reconciliation banner */}
        <Card className="mb-6">
          <CardContent className="flex flex-wrap items-center justify-between gap-4 py-4">
            <div className="flex items-center gap-3">
              {ledger.reconciled ? (
                <CheckCircle2 className="w-6 h-6 text-bike-green" />
              ) : (
                <AlertTriangle className="w-6 h-6 text-destructive" />
              )}
              <div>
                <p className="font-semibold">
                  {ledger.reconciled ? 'Comptes réconciliés' : 'Écart de réconciliation'}
                </p>
                <p className="text-sm text-muted-foreground">
                  Entrées nettes {eur(ledger.net_in)} = comptabilisé {eur(ledger.accounted)}
                </p>
              </div>
            </div>
            <Badge variant={ledger.reconciled ? 'default' : 'destructive'}>
              {ledger.reconciled ? 'Équilibré' : 'Déséquilibré'}
            </Badge>
          </CardContent>
        </Card>

        {/* Account balances */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4 mb-8">
          {accounts.map((a) => (
            <Card key={a}>
              <CardHeader className="pb-2">
                <CardTitle className="text-xs font-medium text-muted-foreground">{ACCOUNT_LABELS[a]}</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-lg font-bold">{eur(ledger.balances[a] ?? 0)}</div>
              </CardContent>
            </Card>
          ))}
        </div>

        {/* Journal */}
        <Card>
          <CardHeader>
            <CardTitle>Journal</CardTitle>
            <CardDescription>{ledger.total} écriture{ledger.total > 1 ? 's' : ''} — 200 plus récentes affichées</CardDescription>
          </CardHeader>
          <CardContent>
            {ledger.entries.length === 0 ? (
              <p className="text-center py-8 text-muted-foreground">Aucune écriture.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-muted-foreground border-b">
                      <th className="py-2 pr-4 font-medium">Date</th>
                      <th className="py-2 pr-4 font-medium">Événement</th>
                      <th className="py-2 pr-4 font-medium">Compte</th>
                      <th className="py-2 pr-4 font-medium text-right">Montant</th>
                      <th className="py-2 pr-4 font-medium">Référence</th>
                      <th className="py-2 font-medium">Libellé</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ledger.entries.map((e) => (
                      <tr key={e.id} className="border-b last:border-0">
                        <td className="py-2 pr-4 whitespace-nowrap text-muted-foreground">
                          {format(new Date(e.occurred_at), 'dd/MM/yy HH:mm', { locale: fr })}
                        </td>
                        <td className="py-2 pr-4">
                          <Badge variant="outline" className="text-xs">{TYPE_LABELS[e.entry_type] ?? e.entry_type}</Badge>
                        </td>
                        <td className="py-2 pr-4">{ACCOUNT_LABELS[e.account] ?? e.account}</td>
                        <td className={`py-2 pr-4 text-right font-medium ${Number(e.amount) < 0 ? 'text-destructive' : 'text-foreground'}`}>
                          {eur(e.amount)}
                        </td>
                        <td className="py-2 pr-4 font-mono text-xs">{e.reference}</td>
                        <td className="py-2 text-muted-foreground">{e.description}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
