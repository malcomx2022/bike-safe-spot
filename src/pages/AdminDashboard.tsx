import { useCallback, useEffect, useState } from "react";
import Navigation from "@/components/Navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api";
import { Navigate, useNavigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import {
  AlertTriangle,
  Banknote,
  Building2,
  CalendarCheck,
  Euro,
  ShieldCheck,
  Users,
} from "lucide-react";
import { formatMoney } from "@/lib/money";

type AdminStats = Awaited<ReturnType<typeof api.adminStats>>;

export default function AdminDashboard() {
  const { user, userRole, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setStats(await api.adminStats());
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Impossible de charger le tableau de bord.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  // Dépendre de l'identifiant, pas de l'objet `user` : une nouvelle référence
  // à chaque rendu relancerait le chargement en boucle.
  const userId = user?.id;
  useEffect(() => {
    if (!userId || userRole !== "admin") return;
    load();
  }, [userId, userRole, load]);

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="w-10 h-10 border-4 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }
  if (!user || userRole !== "admin") return <Navigate to="/" replace />;

  const shell = (children: React.ReactNode) => (
    <div className="min-h-screen bg-background">
      <Navigation userType="admin" />
      <main id="contenu" className="max-w-6xl mx-auto p-6 space-y-6">
        <div>
          <h1 className="text-3xl font-bold">Tableau de bord admin</h1>
          <p className="text-muted-foreground">Vue d'ensemble de la plateforme</p>
        </div>
        {children}
      </main>
    </div>
  );

  if (loading) return shell(<p className="text-muted-foreground">Chargement…</p>);

  if (error || !stats) {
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

  // Ce qu'un admin a à traiter, en tête : ces files n'avancent que par lui.
  const queues = [
    {
      label: "Conciergeries à valider",
      value: stats.pending,
      icon: ShieldCheck,
      color: "text-bike-orange",
      path: "/admin/concierges",
    },
    {
      label: "Litiges ouverts",
      value: stats.open_disputes,
      icon: AlertTriangle,
      color: "text-bike-orange",
      path: "/admin/disputes",
    },
    {
      label: "Reversements à traiter",
      value: stats.pending_payouts,
      icon: Banknote,
      color: "text-bike-orange",
      path: "/admin/payouts",
    },
  ];

  const figures = [
    {
      label: "Utilisateurs",
      value: String(stats.users),
      icon: Users,
      color: "text-bike-blue",
      path: "/admin/users",
    },
    {
      label: "Conciergeries",
      value: String(stats.concierges),
      icon: Building2,
      color: "text-bike-green",
      path: "/admin/concierges",
    },
    {
      label: "Réservations",
      value: String(stats.reservations),
      icon: CalendarCheck,
      color: "text-bike-blue",
      path: "/admin/reports",
    },
    {
      label: "Volume total",
      value: formatMoney(stats.revenue),
      icon: Euro,
      color: "text-bike-green",
      path: "/admin/reports",
    },
    {
      label: "Commissions",
      value: formatMoney(stats.commission),
      hint: "remboursements déduits",
      icon: Euro,
      color: "text-bike-orange",
      path: "/admin/commissions",
    },
    {
      label: "Grand-livre",
      value: "Comptabilité",
      icon: Banknote,
      color: "text-bike-blue",
      path: "/admin/ledger",
    },
  ];

  const statCard = (c: {
    label: string;
    value: string | number;
    hint?: string;
    icon: typeof Users;
    color: string;
    path: string;
    highlight?: boolean;
  }) => (
    <Card
      key={c.label}
      role="link"
      tabIndex={0}
      className={`cursor-pointer hover:shadow-md transition ${
        c.highlight && Number(c.value) > 0 ? "border-bike-orange/50 bg-bike-orange/5" : ""
      }`}
      onClick={() => navigate(c.path)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          navigate(c.path);
        }
      }}
    >
      <CardContent className="p-6 flex items-center justify-between gap-4">
        <div>
          <p className="text-sm text-muted-foreground">{c.label}</p>
          <p className="text-2xl font-bold mt-1">{c.value}</p>
          {c.hint && <p className="text-xs text-muted-foreground mt-1">{c.hint}</p>}
        </div>
        <c.icon className={`w-8 h-8 flex-shrink-0 ${c.color}`} />
      </CardContent>
    </Card>
  );

  return shell(
    <>
      <section>
        <h2 className="text-lg font-semibold mb-3">À traiter</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {queues.map((c) => statCard({ ...c, highlight: true }))}
        </div>
      </section>

      <section>
        <h2 className="text-lg font-semibold mb-3">Vue d'ensemble</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {figures.map(statCard)}
        </div>
      </section>

      <Card>
        <CardHeader>
          <CardTitle>Actions rapides</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Button onClick={() => navigate("/admin/concierges")}>Valider conciergeries</Button>
          <Button variant="outline" onClick={() => navigate("/admin/users")}>
            Gérer utilisateurs
          </Button>
          <Button variant="outline" onClick={() => navigate("/admin/payouts")}>
            Reversements
          </Button>
          <Button variant="outline" onClick={() => navigate("/admin/audit")}>
            Journal d'audit
          </Button>
        </CardContent>
      </Card>
    </>,
  );
}
