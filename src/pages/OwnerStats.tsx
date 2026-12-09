import { useEffect, useState, useCallback } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth';
import { useStaleGuard } from '@/hooks/useStaleGuard';
import { api, ApiError } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import type { OwnerStats } from '@/lib/apiTypes';
import {
  Loader2,
  TrendingUp,
  Wallet,
  Banknote,
  CalendarClock,
  Store,
  Undo2,
  ChevronRight,
} from 'lucide-react';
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
} from 'recharts';

const STATUS_LABELS: Record<string, string> = {
  pending: 'En attente',
  confirmed: 'Confirmée',
  in_progress: 'En cours',
  completed: 'Terminée',
  cancelled: 'Annulée',
};

const fmtDate = (iso: string) =>
  new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));

export default function OwnerStats() {
  const { user, userRole, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const [stats, setStats] = useState<OwnerStats | null>(null);
  const [months, setMonths] = useState(6);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Lot O : passer de 6 à 12 mois puis revenir vite — la réponse de la période quittée
  // n'écrase pas celle de la période affichée.
  const beginLoad = useStaleGuard();
  const load = useCallback(async (m: number) => {
    const stale = beginLoad();
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api.ownerStats(m);
      if (stale()) return;
      setStats(res);
    } catch (error) {
      if (stale()) return;
      // `if (!stats) return null` rendait une page entièrement vide : ni titre,
      // ni menu, juste un toast qui disparaissait au bout de quelques secondes.
      setLoadError(
        error instanceof ApiError ? error.message : 'Impossible de charger les statistiques.',
      );
    } finally {
      if (!stale()) setLoading(false);
    }
  }, [beginLoad]);

  // Dépendre de l'identifiant, pas de l'objet `user` (recréé au rafraîchissement du profil).
  const userId = user?.id;
  useEffect(() => {
    if (userId && userRole === 'owner') load(months);
  }, [userId, userRole, months, load]);

  if (authLoading || (loading && !stats && userRole === 'owner')) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }
  if (!user || userRole !== 'owner') return <Navigate to="/" replace />;

  const periodLabel = `${months} derniers mois`;
  const monthLabels = (stats?.monthly ?? []).map((m) => ({ ...m, label: m.month.slice(2) })); // YY-MM
  const statusBars = Object.entries(stats?.reservations_by_status ?? {}).map(([status, count]) => ({
    status: STATUS_LABELS[status] ?? status,
    count,
  }));

  // Chaque tuile annonce son périmètre : les flux suivent la période choisie,
  // le solde dû n'en a pas. Sans cette mention, un KPI cumulé contredisait la
  // courbe juste en dessous — c'est ce que faisait toute la rangée.
  const kpis = stats
    ? [
        {
          label: 'Revenu net',
          value: formatMoney(stats.totals.net_earned),
          hint: [
            stats.totals.refunded > 0
              ? `${periodLabel} — hors ${formatMoney(stats.totals.refunded)} remboursés`
              : periodLabel,
            // Lot AI (F6) : une part gelée par une contestation bancaire n'est pas encore acquise.
            (stats.totals.on_hold ?? 0) > 0
              ? `dont ${formatMoney(stats.totals.on_hold ?? 0)} gelés (contestation bancaire)`
              : null,
          ]
            .filter(Boolean)
            .join(' ; '),
          icon: Wallet,
          color: 'text-bike-green',
        },
        {
          label: 'Volume (GMV)',
          value: formatMoney(stats.totals.gmv),
          hint: periodLabel,
          icon: TrendingUp,
          color: 'text-bike-blue',
        },
        {
          label: 'Versé',
          value: formatMoney(stats.totals.paid_out),
          hint: periodLabel,
          icon: Banknote,
          color: 'text-primary',
        },
        {
          label: 'Reste à verser',
          value: formatMoney(stats.balance.pending_payout),
          hint: 'à ce jour',
          icon: Undo2,
          color: 'text-bike-orange',
        },
        {
          label: 'Conciergeries',
          value: String(stats.totals.concierges),
          hint: 'actives',
          icon: Store,
          color: 'text-muted-foreground',
        },
        {
          label: 'Réservations à venir',
          value: String(stats.upcoming_count),
          hint: 'à ce jour',
          icon: CalendarClock,
          color: 'text-bike-blue',
        },
      ]
    : [];

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="owner" />
      <main id="contenu" className="container mx-auto px-4 py-8">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-4xl font-bold mb-2">Statistiques</h1>
            <p className="text-muted-foreground">Revenus et activité de vos conciergeries</p>
          </div>
          <div className="flex items-center gap-2">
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
          </div>
        </div>

        {loadError ? (
          <div className="text-center py-20 space-y-4">
            <p className="text-muted-foreground">{loadError}</p>
            <Button variant="outline" onClick={() => load(months)}>
              Réessayer
            </Button>
          </div>
        ) : !stats ? (
          <div className="flex justify-center py-20">
            <Loader2 className="w-8 h-8 animate-spin" />
          </div>
        ) : (
          <>

        {/* KPI tiles */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4 mb-8">
          {kpis.map((k) => (
            <Card key={k.label}>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">{k.label}</CardTitle>
                <k.icon className={`h-4 w-4 ${k.color}`} />
              </CardHeader>
              <CardContent>
                <div className="text-xl font-bold">{k.value}</div>
                <p className="text-xs text-muted-foreground mt-1">{k.hint}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          {/* Net revenue over time */}
          <Card>
            <CardHeader>
              <CardTitle>Revenu net par mois</CardTitle>
              <CardDescription>Ce que vous avez gagné, commission déduite</CardDescription>
            </CardHeader>
            <CardContent>
              <ResponsiveContainer width="100%" height={280}>
                <LineChart data={monthLabels}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                  <XAxis dataKey="label" fontSize={12} />
                  <YAxis fontSize={12} />
                  <Tooltip formatter={(v: number) => formatMoney(v)} />
                  <Line type="monotone" dataKey="revenue" name="Revenu net" stroke="#16a34a" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>

          {/* Reservations over time */}
          <Card>
            <CardHeader>
              <CardTitle>Réservations par mois</CardTitle>
              <CardDescription>Volume d'activité</CardDescription>
            </CardHeader>
            <CardContent>
              <ResponsiveContainer width="100%" height={280}>
                <BarChart data={monthLabels}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                  <XAxis dataKey="label" fontSize={12} />
                  <YAxis allowDecimals={false} fontSize={12} />
                  <Tooltip />
                  <Bar dataKey="reservations" name="Réservations" fill="#2563eb" radius={[4, 4, 0, 0]} />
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
              {statusBars.length === 0 ? (
                <p className="text-muted-foreground text-sm py-8 text-center">Aucune réservation.</p>
              ) : (
                <ResponsiveContainer width="100%" height={280}>
                  <BarChart data={statusBars}>
                    <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                    <XAxis dataKey="status" fontSize={12} />
                    <YAxis allowDecimals={false} fontSize={12} />
                    <Tooltip />
                    <Bar dataKey="count" name="Réservations" fill="#16a34a" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </CardContent>
          </Card>

          {/* Upcoming + per-concierge revenue */}
          <Card>
            <CardHeader>
              <CardTitle>Prochaines réservations</CardTitle>
              <CardDescription>Les 5 arrivées à venir</CardDescription>
            </CardHeader>
            <CardContent>
              {stats.next_reservations.length === 0 ? (
                <p className="text-muted-foreground text-sm py-8 text-center">Aucune réservation à venir.</p>
              ) : (
                <div className="space-y-3">
                  {stats.next_reservations.map((r, i) => (
                    <div key={i} className="flex items-center justify-between gap-3">
                      <div>
                        <span className="font-medium">{r.concierge_name || 'Conciergerie'}</span>
                        <p className="text-xs text-muted-foreground">{fmtDate(r.start_date)}</p>
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {STATUS_LABELS[r.status] ?? r.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Revenue per concierge */}
          {stats.per_concierge.length > 0 && (
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle>Revenu par conciergerie</CardTitle>
                <CardDescription>Votre part, commission déduite — {periodLabel}</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-1">
                  {stats.per_concierge.map((c, i) => (
                    // La carte affichait le brut encaissé sous le titre
                    // « Revenu », juste sous un KPI « Revenu net » : deux
                    // grandeurs différentes sous le même mot.
                    <button
                      key={c.concierge_id}
                      type="button"
                      onClick={() =>
                        navigate(
                          `/owner/commissions?concierge=${c.concierge_id}&nom=${encodeURIComponent(c.name)}`,
                        )
                      }
                      className="w-full flex items-center justify-between rounded-md px-2 py-2 text-left transition-colors hover:bg-accent/50"
                    >
                      <div className="flex items-center gap-3">
                        <span className="text-muted-foreground w-5 text-sm">{i + 1}.</span>
                        <span className="font-medium">{c.name || 'Conciergerie'}</span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="text-xs text-muted-foreground">
                          {formatMoney(c.gross)} encaissés
                        </span>
                        <span className="font-semibold text-bike-green">
                          {formatMoney(c.revenue)}
                        </span>
                        <ChevronRight className="w-4 h-4 text-muted-foreground" />
                      </div>
                    </button>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}
          </div>
          </>
        )}
      </main>
    </div>
  );
}
