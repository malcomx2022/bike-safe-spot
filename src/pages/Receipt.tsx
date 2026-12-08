import { useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import Navigation from "@/components/Navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ArrowLeft, Printer, Download, AlertCircle, CreditCard } from "lucide-react";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { paidBreakdown } from '@/lib/paidAmount';
import { formatMoney } from "@/lib/money";
import type { ReservationDTO } from '@/lib/apiTypes';

type LoadState =
  | { kind: 'loading' }
  // `retry` : panne passagère (réseau, 5xx) — un 403/404 ne changera pas en réessayant.
  | { kind: 'error'; message: string; retry: boolean }
  | { kind: 'unpaid'; reservation: ReservationDTO }
  | { kind: 'ready'; reservation: ReservationDTO };

export default function Receipt() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { userRole } = useAuth();
  const { toast } = useToast();
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [downloading, setDownloading] = useState(false);
  // Lot O : « Réessayer » relance le chargement sans quitter la page.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState({ kind: 'loading' });
    (async () => {
      if (!id) {
        setState({ kind: 'error', message: 'Reçu introuvable.', retry: false });
        return;
      }
      try {
        const reservation = await api.getReservation(id);
        if (cancelled) return;
        // Le serveur ne délivre le PDF qu'après paiement : la page à l'écran
        // doit appliquer la même règle plutôt qu'annoncer un « total payé ».
        // Une annulation avec frais ou un litige partiel laisse `partially_refunded` : le
        // paiement a bien eu lieu et le reçu reste dû.
        setState(
          ['paid', 'partially_refunded'].includes(reservation.payment_status)
            ? { kind: 'ready', reservation }
            : { kind: 'unpaid', reservation },
        );
      } catch (error) {
        if (cancelled) return;
        const message =
          error instanceof ApiError
            ? error.message
            : "Impossible de charger ce reçu.";
        const retry = !(error instanceof ApiError) || error.status >= 500 || error.status === 429;
        setState({ kind: 'error', message, retry });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, attempt]);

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
    } catch (error) {
      const message = error instanceof ApiError ? error.message : "Une erreur est survenue";
      toast({ variant: "destructive", title: "Erreur", description: message });
    } finally {
      setDownloading(false);
    }
  };

  const shell = (children: React.ReactNode) => (
    <div className="min-h-screen bg-muted/30">
      <div className="print:hidden">
        <Navigation userType={userRole || "user"} />
      </div>
      <main id="contenu" className="max-w-3xl mx-auto p-6">{children}</main>
    </div>
  );

  if (state.kind === 'loading') {
    return shell(<p className="text-muted-foreground py-12 text-center">Chargement…</p>);
  }

  if (state.kind === 'error') {
    return shell(
      <Card>
        <CardContent className="flex flex-col items-center justify-center py-12 text-center">
          <AlertCircle className="h-12 w-12 text-muted-foreground mb-4" />
          <h1 className="text-xl font-semibold mb-2">Reçu indisponible</h1>
          <p className="text-muted-foreground mb-6">{state.message}</p>
          <div className="flex flex-wrap justify-center gap-2">
            {state.retry && <Button onClick={() => setAttempt((n) => n + 1)}>Réessayer</Button>}
            <Button variant={state.retry ? 'outline' : 'default'} onClick={() => navigate('/reservations')}>
              Retour à mes réservations
            </Button>
          </div>
        </CardContent>
      </Card>,
    );
  }

  if (state.kind === 'unpaid') {
    return shell(
      <Card>
        <CardContent className="flex flex-col items-center justify-center py-12 text-center">
          <CreditCard className="h-12 w-12 text-muted-foreground mb-4" />
          <h1 className="text-xl font-semibold mb-2">Réservation à régler</h1>
          <p className="text-muted-foreground mb-6">
            Le reçu est édité une fois la réservation payée.
          </p>
          <Button onClick={() => navigate('/payments')}>Payer ma réservation</Button>
        </CardContent>
      </Card>,
    );
  }

  const data = state.reservation;
  const paid = paidBreakdown(data);

  return shell(
    <>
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
                Édité le {format(new Date(), "dd MMMM yyyy", { locale: fr })}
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

          {/* Le reçu client s'en tient à ce que le client a payé. La ventilation
              commission / reversement est une donnée interne, exposée aux rôles
              owner et admin, et absente du PDF officiel (server/src/pdf.ts). */}
          <div className="border-t pt-6 space-y-2">
            <div className="flex justify-between">
              <span>Réservation {String(data.id).slice(0, 8).toUpperCase()}</span>
              <span>{formatMoney(data.total_amount)}</span>
            </div>
            {/* Lot Z : partiellement remboursée, le total payé est le net, jamais le montant initial. */}
            {paid.partial && (
              <div className="flex justify-between text-muted-foreground">
                <span>Remboursé</span>
                <span>−{formatMoney(paid.refunded)}</span>
              </div>
            )}
            <div className="flex justify-between text-lg font-bold border-t pt-3 mt-3">
              <span>{paid.partial ? 'Total payé (après remboursement)' : 'Total payé'}</span>
              <span>{formatMoney(paid.net)}</span>
            </div>
            {data.payment_status === 'partially_refunded' && !paid.partial && (
              <p className="text-sm text-muted-foreground">
                Partiellement remboursé : le montant rendu et le net payé figurent sur le reçu PDF.
              </p>
            )}
          </div>

          <div className="text-xs text-muted-foreground border-t pt-4">
            Réservation créée le {format(new Date(data.created_at), "dd/MM/yyyy")} — Merci de votre confiance.
          </div>
        </CardContent>
      </Card>
    </>,
  );
}
