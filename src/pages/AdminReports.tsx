import { useEffect, useState, useCallback } from 'react';
import { Navigate } from 'react-router-dom';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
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
import { RESERVATION_STATUS_LABELS } from '@/lib/reservationStatus';
import type { AdminReportDTO } from '@/lib/apiTypes';
import { Loader2, TrendingUp, Banknote, Wallet, RotateCcw, Download, ShieldAlert } from 'lucide-react';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import { useStaleGuard } from '@/hooks/useStaleGuard';

const DISPUTE_STATUS_LABELS: Record<string, string> = {
  open: 'Ouvert',
  resolved: 'Résolu',
  rejected: 'Rejeté',
};

/** `2026-08` → `août 26`, plutôt que le `26-08` illisible d'avant. */
const monthLabel = (month: string) => {
  const [year, m] = month.split('-').map(Number);
  return format(new Date(Date.UTC(year, m - 1, 1)), 'MMM yy', { locale: fr });
};

// Teintes du thème plutôt que des hexadécimaux figés, identiques en mode sombre.
const CHART = {
  gmv: 'hsl(var(--bike-blue))',
  commission: 'hsl(var(--bike-green))',
  // `bike-orange` de Tailwind pointe sur `--security-orange` (cf. tailwind.config.ts).
  payouts: 'hsl(var(--security-orange))',
  count: 'hsl(var(--primary))',
};

export default function AdminReports() {
  const { user, userRole, loading: authLoading } = useAuth();
  const { toast } = useToast();
  const [report, setReport] = useState<AdminReportDTO | null>(null);
  const [months, setMonths] = useState(6);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const beginLoad = useStaleGuard();
  const load = useCallback(async (m: number) => {
    const stale = beginLoad();
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api.adminReports(m);
      if (stale()) return;
      setReport(res);
    } catch (error) {
      if (stale()) return;
      // `if (!report) return null` rendait une page entièrement blanche : le
      // toast disparaissait et il ne restait rien sous la navigation.
      setLoadError(
        error instanceof ApiError ? error.message : 'Impossible de charger le reporting.',
      );
    } finally {
      if (!stale()) setLoading(false);
    }
  }, [beginLoad]);

  const userId = user?.id;
  useEffect(() => {
    if (userId && userRole === 'admin') load(months);
  }, [userId, userRole, months, load]);

  const exportCsv = async () => {
    setExporting(true);
    try {
      saveBlob(await api.exportReportsCsv(months), `reporting-${months}-mois.csv`);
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

  if (authLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }
  if (!user || userRole !== 'admin') return <Navigate to="/" replace />;

  const periodLabel = `${months} dernier${months > 1 ? 's' : ''} mois`;
  const monthly = (report?.monthly ?? []).map((m) => ({ ...m, label: monthLabel(m.month) }));
  const reservationBars = Object.entries(report?.reservations_by_status ?? {}).map(
    ([status, count]) => ({ status: RESERVATION_STATUS_LABELS[status] ?? status, count }),
  );
  const disputeBars = Object.entries(report?.disputes_by_status ?? {}).map(([status, count]) => ({
    status: DISPUTE_STATUS_LABELS[status] ?? status,
    count,
  }));

  const kpis = report
    ? [
        { label: 'Volume (GMV)', value: formatMoney(report.totals.gmv), icon: TrendingUp, color: 'text-bike-blue' },
        { label: 'Commission plateforme', value: formatMoney(report.totals.commission), icon: Banknote, color: 'text-bike-green' },
        { label: 'Net propriétaires', value: formatMoney(report.totals.owner_net), icon: Wallet, color: 'text-bike-orange' },
        { label: 'Reversé', value: formatMoney(report.totals.paid_out), icon: Banknote, color: 'text-primary' },
        { label: 'Remboursements', value: String(report.totals.refunded_count), icon: RotateCcw, color: 'text-destructive' },
      ]
    : [];

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="admin" />
      <main id="contenu" className="container mx-auto px-4 py-8">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-4xl font-bold mb-2">Reporting</h1>
            <p className="text-muted-foreground">
              Indicateurs financiers et d'activité de la plateforme
              {report && (
                <>
                  , depuis le{' '}
                  {format(new Date(report.period_start), 'd MMMM yyyy', { locale: fr })}
                </>
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {loading && <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />}
            <Select value={String(months)} onValueChange={(v) => setMonths(Number(v))}>
              <SelectTrigger className="w-44" aria-label="Période">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="3">3 derniers mois</SelectItem>
                <SelectItem value="6">6 derniers mois</SelectItem>
                <SelectItem value="12">12 derniers mois</SelectItem>
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              onClick={exportCsv}
              disabled={exporting || !report}
              className="flex items-center gap-2"
            >
              {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
              Exporter CSV
            </Button>
          </div>
        </div>

        {loadError ? (
          <div className="text-center py-20 space-y-4">
            <p className="text-muted-foreground">{loadError}</p>
            <Button variant="outline" onClick={() => load(months)}>
              Réessayer
            </Button>
          </div>
        ) : !report ? (
          <div className="flex justify-center py-20">
            <Loader2 className="w-8 h-8 animate-spin" />
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4 mb-2">
              {kpis.map((k) => (
                <Card key={k.label}>
                  <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                    <CardTitle className="text-sm font-medium">{k.label}</CardTitle>
                    <k.icon className={`h-4 w-4 ${k.color}`} />
                  </CardHeader>
                  <CardContent>
                    <div className="text-xl font-bold">{k.value}</div>
                  </CardContent>
                </Card>
              ))}
            </div>
            {/* Ces totaux portaient sur toute la base quelle que soit la période :
                le dire lève l'ambiguïté sur ce qu'ils mesurent. */}
            <p className="text-xs text-muted-foreground mb-8">
              Toutes les valeurs de cette page portent sur les {periodLabel}. Le volume (GMV) est
              brut : il inclut les réservations remboursées, que la commission et le net
              propriétaires excluent.
            </p>

            <div className="grid gap-6 lg:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle>Volume & commission par mois</CardTitle>
                  <CardDescription>Volume transigé (GMV) et commission plateforme</CardDescription>
                </CardHeader>
                <CardContent>
                  <ResponsiveContainer width="100%" height={280}>
                    <LineChart data={monthly}>
                      <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                      <XAxis dataKey="label" fontSize={12} />
                      <YAxis fontSize={12} />
                      <Tooltip formatter={(v: number) => formatMoney(v)} />
                      <Legend />
                      <Line type="monotone" dataKey="gmv" name="GMV" stroke={CHART.gmv} strokeWidth={2} dot={false} />
                      <Line type="monotone" dataKey="commission" name="Commission" stroke={CHART.commission} strokeWidth={2} dot={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Reversements par mois</CardTitle>
                  <CardDescription>
                    Montants effectivement versés aux propriétaires, datés du versement — non du
                    mois de la réservation.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <ResponsiveContainer width="100%" height={280}>
                    <BarChart data={monthly}>
                      <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                      <XAxis dataKey="label" fontSize={12} />
                      <YAxis fontSize={12} />
                      <Tooltip formatter={(v: number) => formatMoney(v)} />
                      <Bar dataKey="payouts" name="Reversé" fill={CHART.payouts} radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Réservations par statut</CardTitle>
                </CardHeader>
                <CardContent>
                  {reservationBars.length === 0 ? (
                    <p className="text-muted-foreground text-sm py-8 text-center">
                      Aucune réservation sur la période.
                    </p>
                  ) : (
                    <ResponsiveContainer width="100%" height={280}>
                      <BarChart data={reservationBars}>
                        <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                        <XAxis dataKey="status" fontSize={12} />
                        <YAxis allowDecimals={false} fontSize={12} />
                        <Tooltip />
                        <Bar dataKey="count" name="Réservations" fill={CHART.count} radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  )}
                </CardContent>
              </Card>

              {/* `disputes_by_status` était calculé, transmis et déclaré dans le
                  type de la page — mais rendu nulle part. */}
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <ShieldAlert className="w-5 h-5 text-bike-orange" />
                    Litiges par statut
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {disputeBars.length === 0 ? (
                    <p className="text-muted-foreground text-sm py-8 text-center">
                      Aucun litige sur la période.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {disputeBars.map((d) => (
                        <div key={d.status} className="flex items-center justify-between">
                          <span className="font-medium">{d.status}</span>
                          <span className="font-semibold">{d.count}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card className="lg:col-span-2">
                <CardHeader>
                  <CardTitle>Top conciergeries (revenu)</CardTitle>
                  <CardDescription>Sur les {periodLabel}</CardDescription>
                </CardHeader>
                <CardContent>
                  {report.top_concierges.length === 0 ? (
                    <p className="text-muted-foreground text-sm py-8 text-center">
                      Aucun revenu enregistré sur la période.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {report.top_concierges.map((c, i) => (
                        <div key={c.concierge_id} className="flex items-center justify-between">
                          <div className="flex items-center gap-3">
                            <span className="text-muted-foreground w-5 text-sm">{i + 1}.</span>
                            <span className="font-medium">{c.name || 'Conciergerie'}</span>
                          </div>
                          <span className="font-semibold text-bike-green">
                            {formatMoney(c.revenue)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
