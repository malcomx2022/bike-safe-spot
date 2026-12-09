import { canOpenDispute } from '@/lib/disputes';
import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { useReservations, type Reservation } from '@/hooks/useReservations';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { formatMoney } from '@/lib/money';
import { paidBreakdown } from '@/lib/paidAmount';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import {
  Calendar,
  MapPin,
  Clock,
  AlertCircle,
  QrCode,
  Star,
  AlertTriangle,
  CreditCard,
  ReceiptText,
} from 'lucide-react';
import { reservationCancellationPolicy } from '@/lib/bookingTerms';
import {
  allowsDeposit,
  cyclistCancelClosed,
  paymentStatusClass,
  paymentStatusLabel,
  reservationGroup,
  reservationStatusClass,
  reservationStatusLabel,
  type ReservationGroup,
} from '@/lib/reservationStatus';

const TABS: { value: ReservationGroup; label: string }[] = [
  { value: 'upcoming', label: 'À venir' },
  { value: 'past', label: 'Terminées' },
  { value: 'cancelled', label: 'Annulées' },
];

const formatDateTime = (iso: string) => format(new Date(iso), "d MMMM yyyy 'à' HH:mm", { locale: fr });


/** Durée lisible entre deux dates ISO (ex. « 2 h », « 3 jours »). */
function formatDuration(startIso: string, endIso: string): string {
  const hours = Math.max(1, Math.round((new Date(endIso).getTime() - new Date(startIso).getTime()) / 3_600_000));
  if (hours < 24) return `${hours} h`;
  const days = Math.round(hours / 24);
  return `${days} jour${days > 1 ? 's' : ''}`;
}

/** Rappelle la politique d'annulation acceptée en réservant (lot F : figée, pas celle du jour). */
function cancellationNotice(reservation: Reservation): string {
  if (!['paid', 'partially_refunded'].includes(reservation.payment_status)) {
    return "Cette réservation n'a pas encore été payée : son annulation est sans frais.";
  }
  const policy = reservationCancellationPolicy(reservation);
  if (!policy) {
    return "Le remboursement dépend de la politique d'annulation de la conciergerie.";
  }
  const cutoff = policy.cutoffHours;
  const rate = policy.feeRate;
  if (!rate) {
    return `Annulation gratuite jusqu'à ${cutoff} h avant le début ; le montant vous est remboursé.`;
  }
  return `Annulation gratuite jusqu'à ${cutoff} h avant le début. Passé ce délai, ${Math.round(
    rate * 100,
  )} % du montant est retenu.`;
}

export default function Reservations() {
  const { user, loading: authLoading, userRole } = useAuth();
  const { reservations, counts, total, hasMore, loadingMore, loadMore, loading, error, refetch, cancelReservation } =
    useReservations();
  const navigate = useNavigate();

  useEffect(() => {
    if (!authLoading && !user) {
      navigate('/auth');
    }
  }, [user, authLoading, navigate]);

  if (authLoading || loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-center">
          <div className="w-16 h-16 border-4 border-primary border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-muted-foreground">Chargement...</p>
        </div>
      </div>
    );
  }

  if (!user) return null;

  const userType = userRole === 'admin' ? 'admin' : userRole === 'owner' ? 'owner' : 'user';

  const grouped: Record<ReservationGroup, Reservation[]> = {
    upcoming: [],
    past: [],
    cancelled: [],
  };
  for (const reservation of reservations) grouped[reservationGroup(reservation.status)].push(reservation);
  // Lot J : les onglets comptent toutes les réservations (calcul serveur), pas la page chargée.
  const groupTotals: Record<ReservationGroup, number> = { upcoming: 0, past: 0, cancelled: 0 };
  if (counts) {
    for (const [status, n] of Object.entries(counts.by_status)) groupTotals[reservationGroup(status)] += n ?? 0;
  } else {
    for (const group of Object.keys(grouped) as ReservationGroup[]) groupTotals[group] = grouped[group].length;
  }

  const emptyState = (message: string) => (
    <Card>
      <CardContent className="flex flex-col items-center justify-center py-12">
        <AlertCircle className="h-12 w-12 text-muted-foreground mb-4" />
        <h2 className="text-xl font-semibold mb-2">Aucune réservation</h2>
        <p className="text-muted-foreground mb-6 text-center">{message}</p>
        <Button onClick={() => navigate('/')}>Voir les conciergeries</Button>
      </CardContent>
    </Card>
  );

  const renderCard = (reservation: Reservation) => {
    const concierge = reservation.concierge_services;
    const isPaid = reservation.payment_status === 'paid';
    // Une période de pass est réglée par l'abonnement : elle ne s'annule pas, le pass se
    // résilie depuis « Mes pass » (le serveur refuse d'ailleurs l'annulation, 409).
    const isPassPeriod = Boolean(reservation.pass_id);
    // Lot AG : réservation payée dont le créneau a commencé ⇒ plus d'annulation (le serveur
    // refuse, 409) ; une absence est traitée comme une non-présentation.
    const cancelClosed = cyclistCancelClosed(reservation);
    const canCancel =
      !isPassPeriod && !cancelClosed && (reservation.status === 'pending' || reservation.status === 'confirmed');
    // Le code de dépôt n'a de sens qu'une fois la réservation payée : le serveur
    // refuse d'ailleurs le check-in d'une réservation impayée.
    // Lot C : un remboursement partiel laisse la réservation due, son code reste affiché.
    const canShowCode =
      allowsDeposit(reservation.payment_status) &&
      (reservation.status === 'confirmed' || reservation.status === 'in_progress');

    return (
      <Card key={reservation.id}>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <CardTitle className="mb-1">{concierge?.name ?? `Réservation #${reservation.id.slice(0, 8)}`}</CardTitle>
              {concierge && (
                <p className="flex items-center text-sm text-muted-foreground mb-2">
                  <MapPin className="h-4 w-4 mr-1 text-bike-blue" />
                  {concierge.address}, {concierge.postal_code} {concierge.city}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Badge variant="outline" className={reservationStatusClass(reservation.status)}>
                  {reservationStatusLabel(reservation.status)}
                </Badge>
                <Badge variant="outline" className={paymentStatusClass(reservation.payment_status)}>
                  {paymentStatusLabel(reservation.payment_status)}
                </Badge>
              </div>
            </div>
            <div className="text-right">
              <div className="text-2xl font-bold text-bike-green">
                {/* Lot AF (F3) : remboursée en partie ⇒ ce qui reste payé, pas le montant initial. */}
                {formatMoney(paidBreakdown(reservation).net)}
              </div>
              {paidBreakdown(reservation).partial && (
                <p className="text-xs text-muted-foreground">
                  réglé {formatMoney(paidBreakdown(reservation).initial)}, remboursé {formatMoney(paidBreakdown(reservation).refunded)}
                </p>
              )}
              <p className="text-xs text-muted-foreground">#{reservation.id.slice(0, 8)}</p>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          <div className="grid md:grid-cols-2 gap-4">
            <div className="flex items-start gap-3">
              <Calendar className="h-5 w-5 text-bike-blue mt-0.5" />
              <div>
                <p className="text-sm text-muted-foreground">Période</p>
                <p className="font-semibold">Du {formatDateTime(reservation.start_date)}</p>
                <p className="font-semibold">Au {formatDateTime(reservation.end_date)}</p>
              </div>
            </div>

            <div className="flex items-start gap-3">
              <Clock className="h-5 w-5 text-bike-blue mt-0.5" />
              <div>
                <p className="text-sm text-muted-foreground">Durée</p>
                <p className="font-semibold">{formatDuration(reservation.start_date, reservation.end_date)}</p>
                <p className="text-sm text-muted-foreground mt-1">
                  Réservée le {format(new Date(reservation.created_at), 'PPP', { locale: fr })}
                </p>
              </div>
            </div>
          </div>

          {reservation.special_requests && (
            <div className="p-3 bg-secondary/50 rounded-lg">
              <p className="text-sm text-muted-foreground mb-1">Demandes particulières</p>
              <p className="text-sm">{reservation.special_requests}</p>
            </div>
          )}

          {reservation.expires_at && (
            <p className="text-sm text-muted-foreground">
              À payer avant le {formatDateTime(reservation.expires_at)} : passé ce délai, la réservation est
              annulée et la place libérée.
            </p>
          )}

          {reservation.overstay_status === 'pending' && (
            <div className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm">
              <p className="font-medium">
                Dépassement à régler : {formatMoney(reservation.overstay_amount ?? 0)}
              </p>
              <p className="text-muted-foreground">
                {/* Lot AF (F6) : même règle que les CGU — plafond journalier, paiement séparé. */}
                Vélo récupéré après l'heure de fin — {reservation.overstay_hours ?? 0} h entamée(s) au
                tarif horaire, après 15 minutes de tolérance, dans la limite du tarif journalier. Ce
                montant se règle à part, dans « Paiements », avec son propre reçu.
              </p>
            </div>
          )}
          {reservation.overstay_status === 'paid' && (
            <p className="text-sm text-muted-foreground">
              Dépassement réglé : {formatMoney(reservation.overstay_amount ?? 0)} (reçu dans « Paiements »).
            </p>
          )}
          {(reservation.overstay_status === 'partially_refunded' || reservation.overstay_status === 'refunded') && (
            <p className="text-sm text-muted-foreground">
              Dépassement de {formatMoney(reservation.overstay_amount ?? 0)}{' '}
              {reservation.overstay_status === 'refunded' ? 'remboursé' : 'remboursé en partie'} (détail dans « Paiements »).
            </p>
          )}

          <div className="flex flex-wrap gap-2 pt-2">
            {reservation.overstay_status === 'pending' && (
              <Button onClick={() => navigate('/payments')} className="flex items-center gap-2">
                <CreditCard className="w-4 h-4" />
                Régler le dépassement
              </Button>
            )}
            {reservation.status === 'pending' && !isPaid && (
              <Button onClick={() => navigate('/payments')} className="flex items-center gap-2">
                <CreditCard className="w-4 h-4" />
                Payer
              </Button>
            )}

            {canShowCode && (
              <Button
                variant="outline"
                onClick={() => navigate(`/reservation/${reservation.id}/qr`)}
                className="flex items-center gap-2"
              >
                <QrCode className="w-4 h-4" />
                Voir QR Code
              </Button>
            )}

            {/* Le reçu reste dû après un remboursement partiel (la page /receipt l'affiche). */}
            {allowsDeposit(reservation.payment_status) && (
              <Button
                variant="outline"
                onClick={() => navigate(`/receipt/${reservation.id}`)}
                className="flex items-center gap-2"
              >
                <ReceiptText className="w-4 h-4" />
                Reçu
              </Button>
            )}

            {reservation.status === 'completed' && reservation.has_review === false && (
              <Button
                onClick={() => navigate(`/reservation/${reservation.id}/review`)}
                className="flex items-center gap-2"
              >
                <Star className="w-4 h-4" />
                Laisser un avis
              </Button>
            )}

            {isPassPeriod && ['pending', 'confirmed'].includes(reservation.status) && (
              <Button variant="outline" onClick={() => navigate('/passes')}>
                Gérer mon pass
              </Button>
            )}

            {!isPassPeriod && cancelClosed && reservation.status === 'confirmed' && (
              <p className="text-sm text-muted-foreground">
                Le créneau a commencé : cette réservation ne peut plus être annulée. Une absence est
                traitée comme une non-présentation.
              </p>
            )}

            {canCancel && (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="destructive">Annuler la réservation</Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Annuler cette réservation ?</AlertDialogTitle>
                    <AlertDialogDescription>{cancellationNotice(reservation)}</AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Conserver</AlertDialogCancel>
                    <AlertDialogAction onClick={() => cancelReservation(reservation.id)}>
                      Annuler la réservation
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}

            {canOpenDispute(reservation) && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => navigate(`/disputes?reservation=${reservation.id}`)}
                className="flex items-center gap-2 text-muted-foreground"
              >
                <AlertTriangle className="w-4 h-4" />
                Signaler un litige
              </Button>
            )}
          </div>

          {reservation.status === 'completed' && reservation.has_review === true && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Star className="w-4 h-4 fill-yellow-400 text-yellow-400" />
              <span>Vous avez laissé un avis</span>
            </div>
          )}
        </CardContent>
      </Card>
    );
  };

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType={userType} />

      <main id="contenu" className="container mx-auto px-4 py-8">
        <div className="mb-8">
          <h1 className="text-4xl font-bold mb-2">Mes réservations</h1>
          <p className="text-muted-foreground">Gérez toutes vos réservations de conciergeries vélo</p>
        </div>

        {error ? (
          // Un échec de chargement s'affichait « Vous n'avez pas encore de
          // réservation » : un compte vide et une panne se ressemblaient trait
          // pour trait.
          <Card>
            <CardContent className="flex flex-col items-center justify-center py-12 gap-4">
              <AlertCircle className="h-12 w-12 text-destructive" />
              <h2 className="text-xl font-semibold">Chargement impossible</h2>
              <p className="text-muted-foreground text-center">{error}</p>
              <Button variant="outline" onClick={() => refetch()}>
                Réessayer
              </Button>
            </CardContent>
          </Card>
        ) : reservations.length === 0 ? (
          emptyState("Vous n'avez pas encore de réservation. Explorez nos conciergeries pour en créer une.")
        ) : (
          <>
          {/* Une réservation terminée vit dans le deuxième onglet : une somme due ne doit pas
              attendre que le cycliste aille l'y chercher. */}
          {reservations.some((r) => r.overstay_status === 'pending') && (
            <div
              role="alert"
              className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/5 p-4"
            >
              <p className="text-sm font-medium">
                Vous avez un dépassement à régler (vélo récupéré après l'heure de fin).
              </p>
              <Button size="sm" onClick={() => navigate('/payments')}>
                Voir et régler
              </Button>
            </div>
          )}
          <Tabs defaultValue="upcoming">
            <TabsList className="mb-6">
              {TABS.map((tab) => (
                <TabsTrigger key={tab.value} value={tab.value}>
                  {tab.label} ({groupTotals[tab.value]})
                </TabsTrigger>
              ))}
            </TabsList>

            {TABS.map((tab) => (
              <TabsContent key={tab.value} value={tab.value}>
                {grouped[tab.value].length === 0 ? (
                  groupTotals[tab.value] > 0 ? (
                    <p className="text-muted-foreground">
                      Les réservations de cet onglet sont plus anciennes : affichez la suite ci-dessous.
                    </p>
                  ) : (
                    emptyState(`Aucune réservation dans « ${tab.label} ».`)
                  )
                ) : (
                  <div className="grid gap-6">{grouped[tab.value].map(renderCard)}</div>
                )}
              </TabsContent>
            ))}
          </Tabs>
          {hasMore && (
            <div className="mt-8 flex flex-col items-center gap-3">
              <p className="text-sm text-muted-foreground" aria-live="polite">
                {reservations.length} réservations affichées sur {total}, les plus récentes d'abord.
              </p>
              <Button variant="outline" onClick={() => loadMore()} disabled={loadingMore}>
                {loadingMore ? 'Chargement…' : 'Afficher les réservations plus anciennes'}
              </Button>
            </div>
          )}
          </>
        )}
      </main>
    </div>
  );
}
