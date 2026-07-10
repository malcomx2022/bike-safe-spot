import { useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { api } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ArrowLeft, Printer, Download } from "lucide-react";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import type { ReservationDTO } from '@/lib/apiTypes';

export default function Receipt() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [data, setData] = useState<ReservationDTO | null>(null);
  const [downloading, setDownloading] = useState(false);

  const handleDownloadPdf = async () => {
    if (!id) return;
    setDownloading(true);
    try {
      const blob = await api.downloadReceipt(id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `recu-${id}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast({ variant: "destructive", title: "Erreur", description: e.message });
    } finally {
      setDownloading(false);
    }
  };

  useEffect(() => {
    (async () => {
      if (!id) return;
      try {
        const r = await api.getReservation(id);
        setData(r);
      } catch {
        setData(null);
      }
    })();
  }, [id]);

  if (!data) return <div className="p-8">Chargement…</div>;

  const commission = +(data.total_amount * 0.15).toFixed(2);
  const net = +(data.total_amount - commission).toFixed(2);

  return (
    <div className="min-h-screen bg-muted/30">
      <div className="max-w-3xl mx-auto p-6">
        <div className="flex justify-between mb-4 print:hidden">
          <Button variant="ghost" onClick={() => navigate(-1)}>
            <ArrowLeft className="w-4 h-4 mr-2" /> Retour
          </Button>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => window.print()}>
              <Printer className="w-4 h-4 mr-2" /> Imprimer
            </Button>
            <Button onClick={handleDownloadPdf} disabled={downloading}>
              <Download className="w-4 h-4 mr-2" /> {downloading ? "Génération…" : "PDF"}
            </Button>
          </div>
        </div>

        <Card className="print:shadow-none">
          <CardContent className="p-10 space-y-8">
            <div className="flex justify-between items-start border-b pb-6">
              <div>
                <div className="w-12 h-12 bg-gradient-to-br from-bike-green to-bike-blue rounded-lg flex items-center justify-center mb-2">
                  <span className="text-white font-bold">BC</span>
                </div>
                <h1 className="text-2xl font-bold">BikeConciergerie</h1>
                <p className="text-sm text-muted-foreground">contact@bikeconciergerie.fr</p>
              </div>
              <div className="text-right">
                <h2 className="text-xl font-semibold">Reçu</h2>
                <p className="text-sm text-muted-foreground">N° {String(data.id).slice(0, 8).toUpperCase()}</p>
                <p className="text-sm text-muted-foreground">
                  {format(new Date(data.created_at), "dd MMMM yyyy", { locale: fr })}
                </p>
              </div>
            </div>

            <div>
              <h3 className="font-semibold mb-2">Prestation</h3>
              <p className="font-medium">{data.concierge_services?.name}</p>
              <p className="text-sm text-muted-foreground">
                {data.concierge_services?.address}, {data.concierge_services?.city}
              </p>
              <p className="text-sm mt-2">
                Du {format(new Date(data.start_date), "dd/MM/yyyy HH:mm")} au{" "}
                {format(new Date(data.end_date), "dd/MM/yyyy HH:mm")}
              </p>
            </div>

            <div className="border-t pt-6 space-y-2">
              <div className="flex justify-between">
                <span>Sous-total</span>
                <span>{data.total_amount} €</span>
              </div>
              <div className="flex justify-between text-sm text-muted-foreground">
                <span>Commission plateforme (15%)</span>
                <span>{commission} €</span>
              </div>
              <div className="flex justify-between text-sm text-muted-foreground">
                <span>Reversé à la conciergerie</span>
                <span>{net} €</span>
              </div>
              <div className="flex justify-between text-lg font-bold border-t pt-3 mt-3">
                <span>Total payé</span>
                <span>{data.total_amount} €</span>
              </div>
            </div>

            <div className="text-xs text-muted-foreground border-t pt-4">
              Paiement effectué le {format(new Date(data.created_at), "dd/MM/yyyy")} — Merci de votre confiance.
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
