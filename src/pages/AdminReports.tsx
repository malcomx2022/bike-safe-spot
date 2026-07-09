import { useEffect, useState, useCallback } from 'react';
import { Navigate } from 'react-router-dom';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';
import { api } from '@/lib/api';
import { Loader2, TrendingUp, Banknote, Wallet, RotateCcw } from 'lucide-react';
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

interface Report {
  months: number;
  monthly: { month: string; gmv: number; commission: number; payouts: number; reservations: number }[];
  reservations_by_status: Record<string, number>;
  disputes_by_status: Record<string, number>;
  top_concierges: { concierge_id: string; name: string; revenue: number }[];
  totals: { gmv: number; commission: number; owner_net: number; paid_out: number; refunded_count: number };
}

const eur = (n: number) => `${Number(n).toFixed(2)} €`;

const STATUS_LABELS: Record<string, string> = {
  pending: 'En attente',
  confirmed: 'Confirmée',
  in_progress: 'En cours',
  completed: 'Terminée',
  cancelled: 'Annulée',
  open: 'Ouvert',
  resolved: 'Résolu',
  rejected: 'Rejeté',
};

export default function AdminReports() {
  const { user, userRole, loading: authLoading } = useAuth();
  const { toast } = useToast();
  const [report, setReport] = useState<Report | null>(null);
  const [months, setMonths] = useState(6);
  const [loading, setLoading] = useState(true);

  const load = useCallback(
    async (m: number) => {
      setLoading(true);
      try {
        setReport(await api.adminReports(m));
      } catch {
        toast({ variant: 'destructive', title: 'Erreur', description: 'Impossible de charger le reporting' });
      } finally {
        setLoading(false);
      }
    },
    [toast],
  );

  useEffect(() => {
    if (user && userRole === 'admin') load(months);
  }, [user, userRole, months, load]);

  if (authLoading || (loading && !report && userRole === 'admin')) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }
  if (!user || userRole !== 'admin') return <Navigate to="/" replace />;
  if (!report) return null;

  const monthLabels = report.monthly.map((m) => ({ ...m, label: m.month.slice(2) })); // YY-MM
  const reservationBars = Object.entries(report.reservations_by_status).map(([status, count]) => ({
    status: STATUS_LABELS[status] ?? status,
    count,
  }));

  const kpis = [
    { label: 'Volume (GMV)', value: eur(report.totals.gmv), icon: TrendingUp, color: 'text-bike-blue' },
    { label: 'Commission plateforme', value: eur(report.totals.commission), icon: Banknote, color: 'text-bike-green' },
    { label: 'Net propriétaires', value: eur(report.totals.owner_net), icon: Wallet, color: 'text-bike-orange' },
    { label: 'Reversé', value: eur(report.totals.paid_out), icon: Banknote, color: 'text-primary' },
    { label: 'Remboursements', value: String(report.totals.refunded_count), icon: RotateCcw, color: 'text-destructive' },
  ];

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="admin" />
      <div className="container mx-auto px-4 py-8">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-4xl font-bold mb-2">Reporting</h1>
            <p className="text-muted-foreground">Indicateurs financiers et d'activité de la plateforme</p>
          </div>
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
        </div>

        {/* KPI tiles */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4 mb-8">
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

        <div className="grid gap-6 lg:grid-cols-2">
          {/* Revenue over time */}
          <Card>
            <CardHeader>
              <CardTitle>Volume & commission par mois</CardTitle>
              <CardDescription>Volume transigé (GMV) et commission plateforme</CardDescription>
            </CardHeader>
            <CardContent>
              <ResponsiveContainer width="100%" height={280}>
                <LineChart data={monthLabels}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                  <XAxis dataKey="label" fontSize={12} />
                  <YAxis fontSize={12} />
                  <Tooltip formatter={(v: number) => eur(v)} />
                  <Legend />
                  <Line type="monotone" dataKey="gmv" name="GMV" stroke="#2563eb" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="commission" name="Commission" stroke="#16a34a" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>

          {/* Payouts over time */}
          <Card>
            <CardHeader>
              <CardTitle>Reversements par mois</CardTitle>
              <CardDescription>Montants effectivement versés aux propriétaires</CardDescription>
            </CardHeader>
            <CardContent>
              <ResponsiveContainer width="100%" height={280}>
                <BarChart data={monthLabels}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                  <XAxis dataKey="label" fontSize={12} />
                  <YAxis fontSize={12} />
                  <Tooltip formatter={(v: number) => eur(v)} />
                  <Bar dataKey="payouts" name="Reversé" fill="#f97316" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>

          {/* Reservations by status */}
          <Card>
            <CardHeader>
              <CardTitle>Réservations par statut</CardTitle>
            </CardHeader>
            <CardContent>
              {reservationBars.length === 0 ? (
                <p className="text-muted-foreground text-sm py-8 text-center">Aucune réservation.</p>
              ) : (
                <ResponsiveContainer width="100%" height={280}>
                  <BarChart data={reservationBars}>
                    <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                    <XAxis dataKey="status" fontSize={12} />
                    <YAxis allowDecimals={false} fontSize={12} />
                    <Tooltip />
                    <Bar dataKey="count" name="Réservations" fill="#2563eb" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </CardContent>
          </Card>

          {/* Top concierges */}
          <Card>
            <CardHeader>
              <CardTitle>Top conciergeries (revenu)</CardTitle>
            </CardHeader>
            <CardContent>
              {report.top_concierges.length === 0 ? (
                <p className="text-muted-foreground text-sm py-8 text-center">Aucun revenu enregistré.</p>
              ) : (
                <div className="space-y-3">
                  {report.top_concierges.map((c, i) => (
                    <div key={c.concierge_id} className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <span className="text-muted-foreground w-5 text-sm">{i + 1}.</span>
                        <span className="font-medium">{c.name || 'Conciergerie'}</span>
                      </div>
                      <span className="font-semibold text-bike-green">{eur(c.revenue)}</span>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
