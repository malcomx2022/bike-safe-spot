import { useEffect, useState } from "react";
import Navigation from "@/components/Navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useNavigate } from "react-router-dom";
import { Users, Building2, CalendarCheck, Euro, ShieldCheck } from "lucide-react";

export default function AdminDashboard() {
  const navigate = useNavigate();
  const [stats, setStats] = useState({ users: 0, concierges: 0, pending: 0, reservations: 0, revenue: 0, commission: 0 });

  useEffect(() => {
    (async () => {
      const usersRes: any = await supabase.from("profiles").select("*", { count: "exact", head: true });
      const conciergesRes: any = await supabase.from("concierge_services").select("*", { count: "exact", head: true });
      const pendingRes: any = await (supabase.from("concierge_services") as any).select("*", { count: "exact", head: true }).eq("approval_status", "pending");
      const resData: any = await supabase.from("reservations").select("total_amount, payment_status");
      const users = usersRes.count; const concierges = conciergesRes.count; const pending = pendingRes.count; const res = resData.data;
      const paid = (res || []).filter((r: any) => r.payment_status === "paid");
      const revenue = paid.reduce((s: number, r: any) => s + Number(r.total_amount || 0), 0);
      setStats({
        users: users || 0,
        concierges: concierges || 0,
        pending: pending || 0,
        reservations: (res || []).length,
        revenue,
        commission: +(revenue * 0.15).toFixed(2),
      });
    })();
  }, []);

  const cards = [
    { label: "Utilisateurs", value: stats.users, icon: Users, color: "text-bike-blue", path: "/admin/users" },
    { label: "Conciergeries", value: stats.concierges, icon: Building2, color: "text-bike-green", path: "/admin/concierges" },
    { label: "En attente validation", value: stats.pending, icon: ShieldCheck, color: "text-bike-orange", path: "/admin/concierges" },
    { label: "Réservations", value: stats.reservations, icon: CalendarCheck, color: "text-bike-blue" },
    { label: "Volume payé", value: `${stats.revenue.toFixed(2)} €`, icon: Euro, color: "text-bike-green" },
    { label: "Commissions", value: `${stats.commission.toFixed(2)} €`, icon: Euro, color: "text-bike-orange", path: "/admin/commissions" },
  ];

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="admin" />
      <div className="max-w-6xl mx-auto p-6 space-y-6">
        <div>
          <h1 className="text-3xl font-bold">Tableau de bord admin</h1>
          <p className="text-muted-foreground">Vue d'ensemble de la plateforme</p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {cards.map((c) => (
            <Card key={c.label} className={c.path ? "cursor-pointer hover:shadow-md transition" : ""} onClick={() => c.path && navigate(c.path)}>
              <CardContent className="p-6 flex items-center justify-between">
                <div>
                  <p className="text-sm text-muted-foreground">{c.label}</p>
                  <p className="text-2xl font-bold mt-1">{c.value}</p>
                </div>
                <c.icon className={`w-8 h-8 ${c.color}`} />
              </CardContent>
            </Card>
          ))}
        </div>

        <Card>
          <CardHeader><CardTitle>Actions rapides</CardTitle></CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <Button onClick={() => navigate("/admin/concierges")}>Valider conciergeries</Button>
            <Button variant="outline" onClick={() => navigate("/admin/users")}>Gérer utilisateurs</Button>
            <Button variant="outline" onClick={() => navigate("/admin/payouts")}>Reversements</Button>
            <Button variant="outline" onClick={() => navigate("/admin/commissions")}>Commissions</Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
