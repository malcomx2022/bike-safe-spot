import { useEffect, useState } from "react";
import Navigation from "@/components/Navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { useNavigate } from "react-router-dom";
import { AlertCircle, CreditCard, CheckCircle2, Clock, Receipt, CalendarCheck } from "lucide-react";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { StripePaymentDialog } from "@/components/StripePaymentDialog";
import { formatMoney } from "@/lib/money";
import { paidBreakdown } from "@/lib/paidAmount";
import { isSettledPayment, paymentStatusLabel } from "@/lib/reservationStatus";
import type { ReservationDTO } from '@/lib/apiTypes';
import { useStaleGuard } from "@/hooks/useStaleGuard";

/** Lot J : taille d'une page de l'historique des paiements. */
const HISTORY_PAGE_SIZE = 50;

interface StripeSession {
  /** Ce que règle la session : la réservation, ou son dépassement (paiement séparé). */
  kind: 'booking' | 'overstay';
  reservationId: string;
  clientSecret: string;
  publishableKey: string;
  amountLabel: string;
}

export default function Payments() {
  const { user, userRole, loading: authLoading } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  // Lot J : « À payer » et l'historique sont deux volets calculés en base. Le premier est
  // toujours complet ; le second se charge par pages, avec son total serveur.
  const [due, setDue] = useState<ReservationDTO[]>([]);
  const [history, setHistory] = useState<ReservationDTO[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const beginLoad = useStaleGuard();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [payingId, setPayingId] = useState<string | null>(null);
  const [stripeSession, setStripeSession] = useState<StripeSession | null>(null);

  const load = async () => {
    if (!user) return;
    const stale = beginLoad();
    setLoading(true);
    setLoadingMore(false);
    setLoadError(null);
    try {
      const [dueRows, historyRows, historyCounts] = await Promise.all([
        api.listReservations({ scope: "mine", payment: "due" }),
        api.listReservations({ scope: "mine", payment: "history", limit: HISTORY_PAGE_SIZE }),
        api.reservationCounts({ scope: "mine", payment: "history" }),
      ]);
      if (stale()) return;
      setDue(dueRows || []);
      setHistory(historyRows || []);
      setHistoryTotal(historyCounts.total);
    } catch (error) {
      if (stale()) return;
      // Une panne s'affichait « Aucun paiement en attente » : rien à payer et un
      // chargement raté se ressemblaient trait pour trait.
      setDue([]);
      setHistory([]);
      setHistoryTotal(0);
      setLoadError(error instanceof ApiError ? error.message : "Impossible de charger vos paiements.");
    }
    if (!stale()) setLoading(false);
  };

  /** Lot J : paiements plus anciens, ajoutés à l'historique sans doublon. */
  const loadMoreHistory = async () => {
    if (loadingMore) return;
    const stale = beginLoad();
    setLoadingMore(true);
    try {
      const next = await api.listReservations({
        scope: "mine",
        payment: "history",
        limit: HISTORY_PAGE_SIZE,
        offset: history.length,
      });
      if (stale()) return;
      setHistory((current) => {
        const seen = new Set(current.map((r) => r.id));
        return [...current, ...next.filter((r) => !seen.has(r.id))];
      });
    } catch (error) {
      if (stale()) return;
      const message = error instanceof ApiError ? error.message : "Impossible de charger les paiements suivants.";
      toast({ variant: "destructive", title: "Chargement impossible", description: message });
    } finally {
      if (!stale()) setLoadingMore(false);
    }
  };
  const historyHasMore = history.length < historyTotal;

  useEffect(() => {
    load();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  // Page privée : sans session il n'y a rien à afficher.
  useEffect(() => {
    if (!authLoading && !user) navigate('/auth');
  }, [user, authLoading, navigate]);

  const handlePay = async (r: ReservationDTO, kind: StripeSession['kind'] = 'booking') => {
    const overstay = kind === 'overstay';
    setPayingId(`${kind}:${r.id}`);
    try {
      const intent = overstay ? await api.createOverstayIntent(r.id) : await api.createPaymentIntent(r.id);
      if (intent.mock) {
        // Stripe disabled server-side: settle immediately (dev/local).
        if (overstay) await api.confirmOverstay(r.id);
        else await api.confirmPayment(r.id);
        toast({
          title: "Paiement réussi ✅",
          description: overstay ? "Votre dépassement est réglé." : "Votre réservation est confirmée.",
        });
        load();
      } else {
        // Open the Stripe card form; settlement happens after confirmation.
        setStripeSession({
          kind,
          reservationId: r.id,
          clientSecret: intent.client_secret!,
          publishableKey: intent.publishable_key!,
          amountLabel: formatMoney(overstay ? (r.overstay_amount ?? 0) : r.total_amount),
        });
      }
    } catch (error) {
      // Lot Y : 409 = déjà payé (réglé par le serveur) ou plus payable — relire la liste.
      if (error instanceof ApiError && error.status === 409) {
        toast({ title: "Paiement", description: error.message });
        load();
        return;
      }
      const message = error instanceof ApiError ? error.message : "Une erreur est survenue";
      toast({ variant: "destructive", title: "Paiement échoué", description: message });
    } finally {
      setPayingId(null);
    }
  };

  const handleStripePaid = async () => {
    if (!stripeSession) return;
    const overstay = stripeSession.kind === 'overstay';
    try {
      if (overstay) await api.confirmOverstay(stripeSession.reservationId);
      else await api.confirmPayment(stripeSession.reservationId);
      toast({
        title: "Paiement réussi ✅",
        description: overstay ? "Votre dépassement est réglé." : "Votre réservation est confirmée.",
      });
    } catch {
      // Stripe a confirmé le paiement : l'argent est débité. Seul l'enregistrement
      // côté serveur a échoué, et le webhook Stripe le rattrape (settleReservation
      // est idempotent). Surtout ne pas laisser croire qu'il faut repayer.
      toast({
        title: "Paiement pris en compte",
        description: overstay
          ? "Votre paiement a bien été accepté. Son enregistrement peut prendre quelques instants."
          : "Votre paiement a bien été accepté. La confirmation de la réservation peut prendre quelques instants.",
      });
    } finally {
      setStripeSession(null);
      load();
    }
  };

  const openOverstayReceipt = async (r: ReservationDTO) => {
    try {
      const blob = await api.downloadReceipt(r.id, 'overstay');
      // Même téléchargement que le reçu de la réservation (pages/Receipt.tsx).
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `recu-depassement-${r.id}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      const message = error instanceof ApiError ? error.message : "Une erreur est survenue";
      toast({ variant: "destructive", title: "Reçu indisponible", description: message });
    }
  };

  const pending = due.filter((r) => r.payment_status === "pending" && r.status !== "cancelled");
  // Dépassements : sommes à part, dues après le check-out, avec leur propre reçu.
  const overstayDue = due.filter((r) => r.overstay_status === "pending");
  // Encaissés, y compris remboursés ensuite : l'historique garde la trace du paiement.
  const overstayPaid = history.filter(
    (r) => r.overstay_status === "paid" || r.overstay_status === "partially_refunded" || r.overstay_status === "refunded",
  );
  const settled = history.filter((r) => isSettledPayment(r.payment_status));

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType={userRole || "user"} />
      <main id="contenu" className="max-w-5xl mx-auto p-6 space-y-8">
        <div>
          <h1 className="text-3xl font-bold">Paiements</h1>
          <p className="text-muted-foreground">Gérez vos paiements et téléchargez vos reçus</p>
        </div>

        {loadError ? (
          <Card>
            <CardContent className="flex flex-col items-center justify-center py-12 gap-4">
              <AlertCircle className="h-12 w-12 text-destructive" aria-hidden="true" />
              <h2 className="text-xl font-semibold">Chargement impossible</h2>
              <p className="text-muted-foreground text-center">{loadError}</p>
              <Button variant="outline" onClick={load}>
                Réessayer
              </Button>
            </CardContent>
          </Card>
        ) : (
        <>
        <section>
          <h2 className="text-xl font-semibold mb-3 flex items-center gap-2">
            <Clock className="w-5 h-5" /> À payer ({pending.length + overstayDue.length})
          </h2>
          {loading ? (
            <p className="text-muted-foreground">Chargement…</p>
          ) : pending.length + overstayDue.length === 0 ? (
            <Card><CardContent className="p-6 text-muted-foreground">Aucun paiement en attente.</CardContent></Card>
          ) : (
            <div className="grid gap-4">
              {overstayDue.map((r) => (
                <Card key={`overstay-${r.id}`}>
                  <CardContent className="p-5 flex items-center justify-between gap-4">
                    <div>
                      <p className="font-semibold">
                        Dépassement — {r.concierge_services?.name || "Conciergerie"}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        Fin prévue le {format(new Date(r.end_date), "dd MMM yyyy HH:mm", { locale: fr })} ·{" "}
                        {/* Lot AF (F6) : même barème que les CGU (§ dépassement) — plafond journalier compris. */}
                        {r.overstay_hours ?? 0} h entamée(s) au tarif horaire, dans la limite du tarif journalier
                      </p>
                      <p className="text-lg font-bold text-bike-blue mt-1">{formatMoney(r.overstay_amount ?? 0)}</p>
                      <p className="text-xs text-muted-foreground mt-1">
                        Vélo récupéré après l'heure de fin : ce montant se règle à part, avec son propre reçu ; il
                        ne s'ajoute pas au montant de la réservation.
                      </p>
                      {r.overstay_formal_notice_at && (
                        <p className="text-xs text-destructive mt-1" role="note">
                          Mise en demeure du {format(new Date(r.overstay_formal_notice_at), "dd MMM yyyy", { locale: fr })} :
                          {" "}8 jours après, plus de nouvelle réservation ni de nouveau pass tant que ce montant reste dû.
                          Le paiement lève aussitôt cette restriction.
                        </p>
                      )}
                    </div>
                    <Button onClick={() => handlePay(r, 'overstay')} disabled={payingId === `overstay:${r.id}`}>
                      <CreditCard className="w-4 h-4 mr-2" />
                      {payingId === `overstay:${r.id}` ? "Traitement…" : "Régler le dépassement"}
                    </Button>
                  </CardContent>
                </Card>
              ))}
              {pending.map((r) => (
                <Card key={r.id}>
                  <CardContent className="p-5 flex items-center justify-between gap-4">
                    <div>
                      <p className="font-semibold">{r.concierge_services?.name || "Conciergerie"}</p>
                      <p className="text-sm text-muted-foreground">
                        {format(new Date(r.start_date), "dd MMM yyyy HH:mm", { locale: fr })} →{" "}
                        {format(new Date(r.end_date), "dd MMM yyyy HH:mm", { locale: fr })}
                      </p>
                      <p className="text-lg font-bold text-bike-blue mt-1">{formatMoney(r.total_amount)}</p>
                      {r.expires_at && (
                        <p className="text-xs text-muted-foreground mt-1">
                          À payer avant le {format(new Date(r.expires_at), "dd MMM yyyy HH:mm", { locale: fr })},
                          sinon la réservation est annulée.
                        </p>
                      )}
                    </div>
                    <Button onClick={() => handlePay(r)} disabled={payingId === `booking:${r.id}`}>
                      <CreditCard className="w-4 h-4 mr-2" />
                      {payingId === `booking:${r.id}` ? "Traitement…" : "Payer"}
                    </Button>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </section>

        <section>
          <h2 className="text-xl font-semibold mb-3 flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5 text-bike-green" /> Historique
            {/* Tronqué, le nombre de cartes chargées n'est pas le total : il n'est pas affiché. */}
            {!historyHasMore && ` (${settled.length + overstayPaid.length})`}
          </h2>
          {loading ? (
            <p className="text-muted-foreground">Chargement…</p>
          ) : settled.length + overstayPaid.length === 0 ? (
            <Card><CardContent className="p-6 text-muted-foreground">Aucun paiement pour le moment.</CardContent></Card>
          ) : (
            <div className="grid gap-4">
              {overstayPaid.map((r) => (
                <Card key={`overstay-${r.id}`}>
                  <CardContent className="p-5 flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <p className="font-semibold">
                        Dépassement — {r.concierge_services?.name || "Conciergerie"}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        {format(new Date(r.overstay_paid_at ?? r.end_date), "dd MMM yyyy", { locale: fr })}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 mt-1">
                        {r.overstay_status === "paid" ? (
                          <Badge className="bg-bike-green">Payé</Badge>
                        ) : (
                          <Badge variant="secondary">
                            {r.overstay_status === "refunded" ? "Remboursé" : "Remboursé en partie"}
                          </Badge>
                        )}
                        <span className="text-sm text-muted-foreground">
                          Montant réglé : {formatMoney(r.overstay_amount ?? 0)}
                        </span>
                      </div>
                    </div>
                    {/* Remboursé en totalité : plus rien d'acquis, le serveur ne délivre plus de reçu. */}
                    {r.overstay_status !== "refunded" && (
                      <Button variant="outline" onClick={() => openOverstayReceipt(r)}>
                        <Receipt className="w-4 h-4 mr-2" /> Reçu du dépassement
                      </Button>
                    )}
                  </CardContent>
                </Card>
              ))}
              {settled.map((r) => {
                const refunded = r.payment_status !== "paid";
                return (
                  <Card key={r.id}>
                    <CardContent className="p-5 flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <p className="font-semibold">{r.concierge_services?.name || "Conciergerie"}</p>
                        <p className="text-sm text-muted-foreground">
                          {format(new Date(r.start_date), "dd MMM yyyy", { locale: fr })}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 mt-1">
                          {/* Une annulation tardive retient des frais : le montant
                              réellement remboursé n'est pas porté par la réservation,
                              donc on ne l'invente pas ici. */}
                          {refunded ? (
                            <Badge variant="destructive">{paymentStatusLabel(r.payment_status)}</Badge>
                          ) : (
                            <Badge className="bg-bike-green">Payé</Badge>
                          )}
                          <span className="text-sm text-muted-foreground">
                            {/* Lot Z : partiellement remboursée ⇒ le net payé, pas le montant initial. */}
                            {(() => {
                              const paid = paidBreakdown(r);
                              return paid.partial
                                ? `Payé ${formatMoney(paid.net)} (réglé ${formatMoney(paid.initial)}, remboursé ${formatMoney(paid.refunded)})`
                                : `Montant réglé : ${formatMoney(r.total_amount)}`;
                            })()}
                          </span>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button variant="ghost" onClick={() => navigate("/reservations")}>
                          <CalendarCheck className="w-4 h-4 mr-2" /> Réservation
                        </Button>
                        {/* Lot U : partiellement remboursée, il reste un montant acquis — le serveur
                            délivre le reçu (frais retenus) ; seul un remboursement total n'en a plus. */}
                        {r.payment_status !== "refunded" && (
                          <Button variant="outline" onClick={() => navigate(`/receipt/${r.id}`)}>
                            <Receipt className="w-4 h-4 mr-2" /> Reçu
                          </Button>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
          {!loading && historyHasMore && (
            <div className="mt-6 flex flex-col items-center gap-3">
              <p className="text-sm text-muted-foreground" aria-live="polite">
                {history.length} réservations réglées affichées sur {historyTotal}, les plus récentes d'abord.
              </p>
              <Button variant="outline" onClick={() => loadMoreHistory()} disabled={loadingMore}>
                {loadingMore ? "Chargement…" : "Afficher les paiements plus anciens"}
              </Button>
            </div>
          )}
        </section>
        </>
        )}
      </main>

      {stripeSession && (
        <StripePaymentDialog
          open={!!stripeSession}
          onOpenChange={(open) => !open && setStripeSession(null)}
          clientSecret={stripeSession.clientSecret}
          publishableKey={stripeSession.publishableKey}
          amountLabel={stripeSession.amountLabel}
          description={stripeSession.kind === 'overstay' ? "Réglez votre dépassement par carte bancaire via Stripe." : undefined}
          onPaid={handleStripePaid}
        />
      )}
    </div>
  );
}
