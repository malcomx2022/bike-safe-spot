import { useEffect, useState } from "react";
import Navigation from "@/components/Navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";
import { Navigate, useNavigate } from "react-router-dom";
import { Building2, CalendarCheck, Euro, Star } from "lucide-react";

export default function OwnerDashboard() {
  const { user, userRole, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const [stats, setStats] = useState({ concierges: 0, reservations: 0, revenue: 0, pending: 0 });

  useEffect(() => {
    if (!user || userRole !== 'owner') return;
    (async () => {
      const concierges = await api.listMyConcierges();
      if (concierges.length === 0) { setStats((s) => ({ ...s, concierges: 0 })); return; }
      const res = await api.listReservations({ scope: "owner" });
      const paid = res.filter((r) => r.payment_status === "paid");
      const revenue = paid.reduce((s, r) => s + Number(r.total_amount || 0) * 0.85, 0);
      const pending = res.filter((r) => r.status === "pending").length;
      setStats({ concierges: concierges.length, reservations: res.length, revenue, pending });
    })();
  }, [user, userRole]);

  if (authLoading) {
    return <div className="min-h-screen flex items-center justify-center"><div className="w-10 h-10 border-4 border-primary border-t-transparent rounded-full animate-spin" /></div>;
  }
  if (!user || userRole !== 'owner') return <Navigate to="/" replace />;

  const cards = [
    { label: "Mes conciergeries", value: stats.concierges, icon: Building2, path: "/owner/concierges" },
    { label: "Réservations totales", value: stats.reservations, icon: CalendarCheck },
    { label: "À valider", value: stats.pending, icon: CalendarCheck, path: "/owner/validation" },
    { label: "Revenus (net 85%)", value: `${stats.revenue.toFixed(2)} €`, icon: Euro, path: "/owner/commissions" },
  ];

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="owner" />
      <div className="max-w-6xl mx-auto p-6 space-y-6">
        <h1 className="text-3xl font-bold">Tableau de bord propriétaire</h1>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {cards.map((c) => (
            <Card key={c.label} className={c.path ? "cursor-pointer hover:shadow-md transition" : ""} onClick={() => c.path && navigate(c.path)}>
              <CardContent className="p-6">
                <c.icon className="w-6 h-6 mb-2 text-bike-blue" />
                <p className="text-sm text-muted-foreground">{c.label}</p>
                <p className="text-2xl font-bold mt-1">{c.value}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        <Card>
          <CardHeader><CardTitle>Actions rapides</CardTitle></CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <Button onClick={() => navigate("/owner/concierge/new")}>+ Nouvelle conciergerie</Button>
            <Button variant="outline" onClick={() => navigate("/owner/validation")}>Check-in / Check-out</Button>
            <Button variant="outline" onClick={() => navigate("/owner/commissions")}>Mes revenus</Button>
            <Button variant="outline" onClick={() => navigate("/owner/disputes")}>Litiges</Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
