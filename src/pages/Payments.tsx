import { useEffect, useState } from "react";
import Navigation from "@/components/Navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { useNavigate } from "react-router-dom";
import { CreditCard, CheckCircle2, Clock, Receipt } from "lucide-react";
import { format } from "date-fns";
import { fr } from "date-fns/locale";

export default function Payments() {
  const { user, userRole } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [payingId, setPayingId] = useState<string | null>(null);

  const load = async () => {
    if (!user) return;
    setLoading(true);
    const { data } = await supabase
      .from("reservations")
      .select("*, concierge_services(name, city)")
      .eq("cyclist_id", user.id)
      .order("created_at", { ascending: false });
    setItems(data || []);
    setLoading(false);
  };

  useEffect(() => {
    load();
  }, [user]);

  const handlePay = async (id: string) => {
    setPayingId(id);
    // Mock Stripe : simulate 1.5s network
    await new Promise((r) => setTimeout(r, 1500));
    const { error } = await supabase
      .from("reservations")
      .update({ payment_status: "paid", status: "confirmed" })
      .eq("id", id);
    setPayingId(null);
    if (error) {
      toast({ variant: "destructive", title: "Paiement échoué", description: error.message });
      return;
    }
    toast({ title: "Paiement réussi ✅", description: "Votre réservation est confirmée." });
    load();
  };

  const pending = items.filter((r) => r.payment_status === "pending" && r.status !== "cancelled");
  const paid = items.filter((r) => r.payment_status === "paid");

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType={(userRole as any) || "user"} />
      <div className="max-w-5xl mx-auto p-6 space-y-8">
        <div>
          <h1 className="text-3xl font-bold">Paiements</h1>
          <p className="text-muted-foreground">Gérez vos paiements et téléchargez vos reçus</p>
        </div>

        <section>
          <h2 className="text-xl font-semibold mb-3 flex items-center gap-2">
            <Clock className="w-5 h-5" /> À payer ({pending.length})
          </h2>
          {loading ? (
            <p className="text-muted-foreground">Chargement…</p>
          ) : pending.length === 0 ? (
            <Card><CardContent className="p-6 text-muted-foreground">Aucun paiement en attente.</CardContent></Card>
          ) : (
            <div className="grid gap-4">
              {pending.map((r) => (
                <Card key={r.id}>
                  <CardContent className="p-5 flex items-center justify-between gap-4">
                    <div>
                      <p className="font-semibold">{r.concierge_services?.name || "Conciergerie"}</p>
                      <p className="text-sm text-muted-foreground">
                        {format(new Date(r.start_date), "dd MMM yyyy HH:mm", { locale: fr })} →{" "}
                        {format(new Date(r.end_date), "dd MMM yyyy HH:mm", { locale: fr })}
                      </p>
                      <p className="text-lg font-bold text-bike-blue mt-1">{r.total_amount} €</p>
                    </div>
                    <Button onClick={() => handlePay(r.id)} disabled={payingId === r.id}>
                      <CreditCard className="w-4 h-4 mr-2" />
                      {payingId === r.id ? "Traitement…" : "Payer"}
                    </Button>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </section>

        <section>
          <h2 className="text-xl font-semibold mb-3 flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5 text-bike-green" /> Historique ({paid.length})
          </h2>
          <div className="grid gap-4">
            {paid.map((r) => (
              <Card key={r.id}>
                <CardContent className="p-5 flex items-center justify-between gap-4">
                  <div>
                    <p className="font-semibold">{r.concierge_services?.name || "Conciergerie"}</p>
                    <p className="text-sm text-muted-foreground">
                      {format(new Date(r.start_date), "dd MMM yyyy", { locale: fr })}
                    </p>
                    <Badge className="mt-1 bg-bike-green">Payé — {r.total_amount} €</Badge>
                  </div>
                  <Button variant="outline" onClick={() => navigate(`/receipt/${r.id}`)}>
                    <Receipt className="w-4 h-4 mr-2" /> Reçu
                  </Button>
                </CardContent>
              </Card>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
