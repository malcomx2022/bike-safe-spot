import { useCallback, useEffect, useState } from "react";
import Navigation from "@/components/Navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";
import { Navigate, useNavigate } from "react-router-dom";
import { AlertTriangle, Building2, CalendarCheck, Euro, LogIn, Plus } from "lucide-react";
import { formatMoney } from "@/lib/money";
import type { ConciergeDTO, OwnerStats } from "@/lib/apiTypes";

type Loaded = { stats: OwnerStats; concierges: ConciergeDTO[] };

export default function OwnerDashboard() {
  const { user, userRole, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState<Loaded | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // Les totaux viennent du serveur (`/owner/stats`), qui les dérive des
      // commissions réelles : aucun taux de commission n'est recalculé ici.
      const [stats, concierges] = await Promise.all([
        api.ownerStats(),
        api.listMyConcierges(),
      ]);
      setData({ stats, concierges });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Impossible de charger votre tableau de bord.");
    } finally {
      setLoading(false);
    }
  }, []);

  // Dépendre de l'identifiant, pas de l'objet `user` : une nouvelle référence
  // à chaque rendu relancerait le chargement en boucle.
  const userId = user?.id;
  useEffect(() => {
    if (!userId || userRole !== "owner") return;
    load();
  }, [userId, userRole, load]);

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="w-10 h-10 border-4 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }
  if (!user || userRole !== "owner") return <Navigate to="/" replace />;

  const shell = (children: React.ReactNode) => (
    <div className="min-h-screen bg-background">
      <Navigation userType="owner" />
      <main id="contenu" className="max-w-6xl mx-auto p-6 space-y-6">
        <h1 className="text-3xl font-bold">Tableau de bord propriétaire</h1>
        {children}
      </main>
    </div>
  );

  if (loading) {
    return shell(<p className="text-muted-foreground">Chargement…</p>);
  }

  if (error || !data) {
    return shell(
      <Card>
        <CardContent className="flex flex-col items-center justify-center py-12 text-center">
          <AlertTriangle className="h-10 w-10 text-muted-foreground mb-4" />
          <p className="text-muted-foreground mb-6">{error}</p>
          <Button onClick={load}>Réessayer</Button>
        </CardContent>
      </Card>,
    );
  }

  const { stats, concierges } = data;
  const byStatus = stats.reservations_by_status;
  // Ce que le propriétaire a réellement à faire : accueillir les arrivées
  // (confirmées) et enregistrer les départs (en cours). Une réservation
  // `pending` n'est pas payée — le serveur en refuse le check-in.
  const toHandle = (byStatus.confirmed ?? 0) + (byStatus.in_progress ?? 0);
  const awaitingApproval = concierges.filter((c) => c.approval_status === "pending").length;

  if (concierges.length === 0) {
    return shell(
      <Card>
        <CardContent className="flex flex-col items-center justify-center py-12 text-center">
          <Building2 className="h-10 w-10 text-muted-foreground mb-4" />
          <h2 className="text-xl font-semibold mb-2">Aucune conciergerie</h2>
          <p className="text-muted-foreground mb-6">
            Créez votre première conciergerie pour commencer à recevoir des réservations.
          </p>
          <Button onClick={() => navigate("/owner/concierge/new")}>
            <Plus className="w-4 h-4 mr-2" /> Créer ma conciergerie
          </Button>
        </CardContent>
      </Card>,
    );
  }

  const cards = [
    {
      label: "Mes conciergeries",
      value: String(stats.totals.concierges),
      icon: Building2,
      path: "/owner/concierges",
    },
    {
      label: "Réservations à venir",
      value: String(stats.upcoming_count),
      hint: `${stats.totals.reservations_total} au total`,
      icon: CalendarCheck,
      path: "/owner/agenda",
    },
    {
      label: "Arrivées et départs à traiter",
      value: String(toHandle),
      icon: LogIn,
      path: "/owner/validation",
    },
    {
      label: "Revenus nets",
      value: formatMoney(stats.totals.net_earned),
      // Le solde dû ne dépend pas de la fenêtre choisie sur l'écran Statistiques.
      hint: `${formatMoney(stats.balance.pending_payout)} restant à verser`,
      icon: Euro,
      path: "/owner/commissions",
    },
  ];

  return shell(
    <>
      {awaitingApproval > 0 && (
        <Card className="border-yellow-500/40 bg-yellow-500/5">
          <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="h-5 w-5 text-yellow-700 mt-0.5" />
              <div>
                <p className="font-medium">
                  {awaitingApproval} conciergerie{awaitingApproval > 1 ? "s" : ""} en attente de
                  validation
                </p>
                <p className="text-sm text-muted-foreground">
                  Elle{awaitingApproval > 1 ? "s ne sont" : " n'est"} pas encore visible
                  {awaitingApproval > 1 ? "s" : ""} des cyclistes tant que notre équipe ne
                  {awaitingApproval > 1 ? " les" : " l'"}a pas validée{awaitingApproval > 1 ? "s" : ""}.
                </p>
              </div>
            </div>
            <Button variant="outline" onClick={() => navigate("/owner/concierges")}>
              Voir mes conciergeries
            </Button>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {cards.map((c) => (
          <Card
            key={c.label}
            role="link"
            tabIndex={0}
            className="cursor-pointer hover:shadow-md transition"
            onClick={() => navigate(c.path)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                navigate(c.path);
              }
            }}
          >
            <CardContent className="p-6">
              <c.icon className="w-6 h-6 mb-2 text-bike-blue" />
              <p className="text-sm text-muted-foreground">{c.label}</p>
              <p className="text-2xl font-bold mt-1">{c.value}</p>
              {c.hint && <p className="text-xs text-muted-foreground mt-1">{c.hint}</p>}
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Actions rapides</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Button onClick={() => navigate("/owner/concierge/new")}>
            <Plus className="w-4 h-4 mr-2" /> Nouvelle conciergerie
          </Button>
          <Button variant="outline" onClick={() => navigate("/owner/validation")}>
            Check-in / Check-out
          </Button>
          <Button variant="outline" onClick={() => navigate("/owner/commissions")}>
            Mes revenus
          </Button>
          <Button variant="outline" onClick={() => navigate("/owner/disputes")}>
            Litiges
          </Button>
        </CardContent>
      </Card>
    </>,
  );
}
