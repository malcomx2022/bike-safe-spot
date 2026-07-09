import { useState } from "react";
import Navigation from "@/components/Navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { AlertTriangle } from "lucide-react";

interface Dispute {
  id: string;
  reservationId: string;
  reason: string;
  status: "open" | "resolved";
  createdAt: string;
}

// Démo locale (sans table dédiée en base pour l'instant)
export default function Disputes() {
  const { userRole } = useAuth();
  const { toast } = useToast();
  const [disputes, setDisputes] = useState<Dispute[]>(() => {
    const raw = localStorage.getItem("demo_disputes");
    return raw ? JSON.parse(raw) : [];
  });
  const [resId, setResId] = useState("");
  const [reason, setReason] = useState("");

  const persist = (list: Dispute[]) => {
    setDisputes(list);
    localStorage.setItem("demo_disputes", JSON.stringify(list));
  };

  const submit = () => {
    if (!resId || !reason) {
      toast({ variant: "destructive", title: "Champs requis" });
      return;
    }
    const next: Dispute = {
      id: crypto.randomUUID(),
      reservationId: resId,
      reason,
      status: "open",
      createdAt: new Date().toISOString(),
    };
    persist([next, ...disputes]);
    setResId(""); setReason("");
    toast({ title: "Litige déclaré", description: "Un administrateur vous répondra sous 48h." });
  };

  const resolve = (id: string) => {
    persist(disputes.map((d) => (d.id === id ? { ...d, status: "resolved" } : d)));
    toast({ title: "Litige résolu" });
  };

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType={(userRole as any) || "user"} />
      <div className="max-w-4xl mx-auto p-6 space-y-6">
        <div className="flex items-center gap-3">
          <AlertTriangle className="w-7 h-7 text-bike-orange" />
          <h1 className="text-3xl font-bold">Litiges</h1>
        </div>

        <Card>
          <CardHeader><CardTitle>Déclarer un litige</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <Input placeholder="ID de la réservation" value={resId} onChange={(e) => setResId(e.target.value)} />
            <Textarea placeholder="Décrivez le problème…" value={reason} onChange={(e) => setReason(e.target.value)} rows={4} />
            <Button onClick={submit}>Envoyer</Button>
          </CardContent>
        </Card>

        <div>
          <h2 className="text-xl font-semibold mb-3">Historique ({disputes.length})</h2>
          <div className="grid gap-3">
            {disputes.length === 0 && <p className="text-muted-foreground">Aucun litige.</p>}
            {disputes.map((d) => (
              <Card key={d.id}>
                <CardContent className="p-4 flex justify-between items-start gap-4">
                  <div className="flex-1">
                    <p className="text-sm text-muted-foreground">Réservation {d.reservationId.slice(0, 8)}</p>
                    <p className="mt-1">{d.reason}</p>
                    <p className="text-xs text-muted-foreground mt-2">{new Date(d.createdAt).toLocaleString("fr-FR")}</p>
                  </div>
                  <div className="flex flex-col items-end gap-2">
                    <Badge variant={d.status === "open" ? "destructive" : "outline"}>
                      {d.status === "open" ? "Ouvert" : "Résolu"}
                    </Badge>
                    {d.status === "open" && (
                      <Button size="sm" variant="outline" onClick={() => resolve(d.id)}>Marquer résolu</Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
