import { useEffect, useState, useCallback } from 'react';
import { Navigate } from 'react-router-dom';
import Navigation from '@/components/Navigation';
import StripeReconciliationCard from '@/components/StripeReconciliationCard';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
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
import { formatMoney } from '@/lib/money';
import type { LedgerDTO } from '@/lib/apiTypes';
import {
  Loader2,
  Download,
  BookOpen,
  CheckCircle2,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  X,
} from 'lucide-react';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import { useStaleGuard } from '@/hooks/useStaleGuard';

const ACCOUNTS = [
  'gmv',
  'platform_commission',
  'owner_payable',
  'owner_paid',
  'refund',
  'cancellation_fee',
  'host_penalty',
  'host_payment',
] as const;

const ACCOUNT_LABELS: Record<string, string> = {
  gmv: 'Volume (GMV)',
  platform_commission: 'Commission plateforme',
  owner_payable: 'Dû aux propriétaires',
  owner_paid: 'Versé aux propriétaires',
  refund: 'Remboursé',
  cancellation_fee: "Frais d'annulation",
  host_penalty: 'Pénalités des hôtes',
  host_payment: 'Payé directement par les hôtes',
};

const TYPE_LABELS: Record<string, string> = {
  payment: 'Paiement',
  payout: 'Versement',
  refund: 'Remboursement',
  cancellation: 'Annulation',
};

const PAGE_SIZE = 100;

export default function AdminLedger() {
  const { user, userRole, loading: authLoading } = useAuth();
  const { toast } = useToast();
  const [ledger, setLedger] = useState<LedgerDTO | null>(null);
  const [type, setType] = useState('all');
  const [account, setAccount] = useState<string | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const filters = {
    type: type === 'all' ? undefined : type,
    account: account ?? undefined,
    from: from || undefined,
    // Une date de fin s'entend inclusive : sans cela, filtrer « au 31/08 »
    // excluait toutes les écritures de cette journée.
    to: to ? `${to}T23:59:59.999Z` : undefined,
  };

  const beginLoad = useStaleGuard();
  const load = useCallback(async (params: typeof filters, offset: number) => {
    const stale = beginLoad();
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api.adminLedger({ ...params, limit: PAGE_SIZE, offset });
      if (stale()) return;
      setLedger(res);
    } catch (error) {
      if (stale()) return;
      // `if (!ledger) return null` rendait une page entièrement blanche.
      setLoadError(
        error instanceof ApiError ? error.message : 'Impossible de charger le grand-livre.',
      );
    } finally {
      if (!stale()) setLoading(false);
    }
  }, [beginLoad]);

  const userId = user?.id;
  useEffect(() => {
    if (!userId || userRole !== 'admin') return;
    load(
      {
        type: type === 'all' ? undefined : type,
        account: account ?? undefined,
        from: from || undefined,
        to: to ? `${to}T23:59:59.999Z` : undefined,
      },
      page * PAGE_SIZE,
    );
  }, [userId, userRole, type, account, from, to, page, load]);

  // Tout changement de filtre ramène à la première page : rester en page 30
  // d'un filtre qui n'a plus que deux écritures afficherait une liste vide.
  const onFilterChange = (apply: () => void) => {
    setPage(0);
    apply();
  };

  if (authLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }
  if (!user || userRole !== 'admin') return <Navigate to="/" replace />;

  const exportCsv = async () => {
    setExporting(true);
    try {
      saveBlob(await api.exportLedgerCsv(filters), 'grand-livre.csv');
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

  const total = ledger?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const firstRow = total === 0 ? 0 : page * PAGE_SIZE + 1;
  const lastRow = Math.min(total, (page + 1) * PAGE_SIZE);
  const hasFilter = type !== 'all' || account !== null || !!from || !!to;

  const resetFilters = () => {
    setPage(0);
    setType('all');
    setAccount(null);
    setFrom('');
    setTo('');
  };

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="admin" />
      <main id="contenu" className="container mx-auto px-4 py-8">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div className="flex items-center gap-3">
            <BookOpen className="w-7 h-7 text-bike-blue" />
            <div>
              <h1 className="text-4xl font-bold">Grand-livre</h1>
              <p className="text-muted-foreground">
                Journal comptable de tous les mouvements financiers
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {loading && <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />}
            <Button
              variant="outline"
              onClick={exportCsv}
              disabled={exporting}
              className="flex items-center gap-2"
            >
              {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
              Exporter CSV
            </Button>
          </div>
        </div>

        <Card className="mb-6">
          <CardContent className="flex flex-wrap items-end gap-4 p-4">
            <div className="space-y-1">
              <Label htmlFor="ledger-type">Type d'événement</Label>
              <Select value={type} onValueChange={(v) => onFilterChange(() => setType(v))}>
                <SelectTrigger id="ledger-type" className="w-44" aria-label="Type d'événement">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Tous les événements</SelectItem>
                  {Object.entries(TYPE_LABELS).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="ledger-from">Du</Label>
              <Input
                id="ledger-from"
                type="date"
                className="w-40"
                value={from}
                onChange={(e) => onFilterChange(() => setFrom(e.target.value))}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ledger-to">Au</Label>
              <Input
                id="ledger-to"
                type="date"
                className="w-40"
                value={to}
                onChange={(e) => onFilterChange(() => setTo(e.target.value))}
              />
            </div>
            {hasFilter && (
              <Button variant="ghost" onClick={resetFilters} className="flex items-center gap-2">
                <X className="w-4 h-4" />
                Réinitialiser
              </Button>
            )}
            <p className="text-xs text-muted-foreground ml-auto">
              L'export CSV reprend les filtres affichés.
            </p>
          </CardContent>
        </Card>

        {loadError ? (
          <div className="text-center py-20 space-y-4">
            <p className="text-muted-foreground">{loadError}</p>
            <Button variant="outline" onClick={() => load(filters, page * PAGE_SIZE)}>
              Réessayer
            </Button>
          </div>
        ) : !ledger ? (
          <div className="flex justify-center py-20">
            <Loader2 className="w-8 h-8 animate-spin" />
          </div>
        ) : (
          <>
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
                      Entrées nettes {formatMoney(ledger.net_in)} = comptabilisé{' '}
                      {formatMoney(ledger.accounted)}
                    </p>
                    {/* Le contrôle ignore les filtres type/compte à dessein : un
                        sous-ensemble ainsi filtré ne s'équilibre pas. Le dire évite
                        de lire ce bandeau comme s'il suivait le filtre. */}
                    <p className="text-xs text-muted-foreground mt-1">
                      {ledger.reconciliation_scope === 'range'
                        ? 'Sur la période sélectionnée, tous types et comptes confondus.'
                        : "Sur l'ensemble du journal, tous types et comptes confondus."}
                    </p>
                  </div>
                </div>
                <Badge variant={ledger.reconciled ? 'default' : 'destructive'}>
                  {ledger.reconciled ? 'Équilibré' : 'Déséquilibré'}
                </Badge>
              </CardContent>
            </Card>

            <StripeReconciliationCard from={filters.from} to={filters.to} />

            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4 mb-2">
              {ACCOUNTS.map((a) => {
                const active = account === a;
                return (
                  <Card
                    key={a}
                    role="button"
                    tabIndex={0}
                    aria-pressed={active}
                    // Six tuiles de compte étaient affichées sans être cliquables,
                    // alors que la route filtre par compte depuis toujours.
                    onClick={() => onFilterChange(() => setAccount(active ? null : a))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onFilterChange(() => setAccount(active ? null : a));
                      }
                    }}
                    className={`cursor-pointer transition-colors hover:bg-accent/50 ${
                      active ? 'ring-2 ring-primary' : ''
                    }`}
                  >
                    <CardHeader className="pb-2">
                      <CardTitle className="text-xs font-medium text-muted-foreground">
                        {ACCOUNT_LABELS[a]}
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="text-lg font-bold">
                        {formatMoney(ledger.balances[a] ?? 0)}
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground mb-8">
              {ledger.balances_scope === 'filtered'
                ? 'Soldes calculés sur le filtre affiché. Cliquez une tuile pour isoler son compte.'
                : "Soldes sur l'ensemble du journal. Cliquez une tuile pour isoler son compte."}
            </p>

            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <CardTitle>Journal</CardTitle>
                    <CardDescription>
                      {total === 0
                        ? 'Aucune écriture'
                        : `Écritures ${firstRow} à ${lastRow} sur ${total}`}
                    </CardDescription>
                  </div>
                  {pageCount > 1 && (
                    <div className="flex items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        aria-label="Page précédente"
                        disabled={page === 0 || loading}
                        onClick={() => setPage((p) => Math.max(0, p - 1))}
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </Button>
                      <span className="text-sm text-muted-foreground">
                        Page {page + 1} sur {pageCount}
                      </span>
                      <Button
                        variant="outline"
                        size="sm"
                        aria-label="Page suivante"
                        disabled={page + 1 >= pageCount || loading}
                        onClick={() => setPage((p) => p + 1)}
                      >
                        <ChevronRight className="w-4 h-4" />
                      </Button>
                    </div>
                  )}
                </div>
              </CardHeader>
              <CardContent>
                {ledger.entries.length === 0 ? (
                  <p className="text-center py-8 text-muted-foreground">
                    {hasFilter
                      ? 'Aucune écriture ne correspond à ces filtres.'
                      : 'Aucune écriture.'}
                  </p>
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
                              <Badge variant="outline" className="text-xs">
                                {TYPE_LABELS[e.entry_type] ?? e.entry_type}
                              </Badge>
                            </td>
                            <td className="py-2 pr-4">{ACCOUNT_LABELS[e.account] ?? e.account}</td>
                            <td
                              className={`py-2 pr-4 text-right font-medium tabular-nums ${
                                Number(e.amount) < 0 ? 'text-destructive' : 'text-foreground'
                              }`}
                            >
                              {formatMoney(e.amount)}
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
          </>
        )}
      </main>
    </div>
  );
}
