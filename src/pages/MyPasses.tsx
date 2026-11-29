import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import { AlertCircle, Loader2, MapPin, QrCode, Ticket } from 'lucide-react';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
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
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';
import { api, ApiError } from '@/lib/api';
import type { PassDTO, PassStatus } from '@/lib/apiTypes';
import { formatMoney } from '@/lib/money';

const STATUS: Record<PassStatus, { label: string; className: string }> = {
  pending: { label: 'Paiement en attente', className: 'bg-yellow-100 text-yellow-800 border-yellow-200' },
  active: { label: 'Actif', className: 'bg-green-100 text-green-800 border-green-200' },
  past_due: { label: 'Paiement échoué', className: 'bg-red-100 text-red-800 border-red-200' },
  cancelled: { label: 'Résilié', className: 'bg-gray-100 text-gray-700 border-gray-200' },
  expired: { label: 'Expiré', className: 'bg-gray-100 text-gray-700 border-gray-200' },
};
const OPEN: PassStatus[] = ['pending', 'active', 'past_due'];
/** L'activation suit le webhook Stripe : on ne guette qu'un pass tout juste souscrit. */
const ACTIVATION_WINDOW_MS = 2 * 60_000;
const POLL_MS = 3_000;

const day = (iso: string) => format(new Date(iso), 'd MMMM yyyy', { locale: fr });
const awaitingActivation = (p: PassDTO) =>
  p.status === 'pending' && Date.now() - new Date(p.created_at).getTime() < ACTIVATION_WINDOW_MS;

/** Ce que le titulaire doit savoir de son pass, selon son état. */
function situation(p: PassDTO): string {
  switch (p.status) {
    case 'pending':
      return awaitingActivation(p)
        ? 'Activation en cours : votre pass apparaît ici dès la confirmation du paiement.'
        : "Le paiement n'a pas abouti. Annulez cette demande pour reprendre un pass.";
    case 'active':
      if (!p.ends_at) return '';
      return p.auto_renew
        ? `Prochain prélèvement le ${day(p.ends_at)}.`
        : `Résilié : votre place reste réservée jusqu'au ${day(p.ends_at)}, sans nouveau prélèvement.`;
    case 'past_due':
      return "Le dernier prélèvement a échoué : aucune nouvelle période n'est ouverte tant qu'il n'est pas régularisé. Une nouvelle tentative est faite automatiquement.";
    default:
      return p.ends_at ? `Terminé le ${day(p.ends_at)}.` : 'Ce pass est terminé.';
  }
}

/** « Mon pass » (lot B3b) : abonnements du cycliste, accès à la période en cours, résiliation. */
export default function MyPasses() {
  const { user, userRole, loading: authLoading } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [cancelling, setCancelling] = useState<string | null>(null);

  const { data: passes, isLoading, error, refetch } = useQuery({
    queryKey: ['passes', 'mine'],
    queryFn: () => api.listMyPasses(),
    enabled: !!user,
    refetchInterval: (query) => (query.state.data?.some(awaitingActivation) ? POLL_MS : false),
  });

  if (!authLoading && !user) return <Navigate to="/auth" replace />;

  const cancel = async (pass: PassDTO) => {
    setCancelling(pass.id);
    try {
      const updated = await api.cancelPass(pass.id);
      queryClient.setQueryData<PassDTO[]>(['passes', 'mine'], (list) =>
        list?.map((p) => (p.id === updated.id ? updated : p)),
      );
      toast({
        title: updated.status === 'cancelled' ? 'Demande annulée' : 'Pass résilié',
        description:
          updated.status !== 'cancelled' && updated.ends_at
            ? `Votre place reste réservée jusqu'au ${day(updated.ends_at)}.`
            : undefined,
      });
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Résiliation impossible',
        description: err instanceof ApiError ? err.message : 'Réessayez dans un instant.',
      });
    } finally {
      setCancelling(null);
    }
  };

  const renderPass = (pass: PassDTO) => {
    const site = pass.concierge_services;
    const status = STATUS[pass.status] ?? STATUS.expired;
    const period = pass.last_period;
    const yearly = pass.plan.code === 'yearly';
    // Le code d'accès est celui de la période payée en cours.
    const canShowCode = pass.status === 'active' && !!period && ['confirmed', 'in_progress'].includes(period.status);
    const neverPaid = pass.status === 'pending';
    const canCancel = OPEN.includes(pass.status) && (pass.auto_renew || neverPaid);

    return (
      <Card key={pass.id}>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <CardTitle className="mb-1">{site?.name ?? 'Site retiré'}</CardTitle>
              {site && (
                <p className="flex items-center text-sm text-muted-foreground mb-2">
                  <MapPin className="h-4 w-4 mr-1 text-bike-blue" />
                  {site.address}, {site.city}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Badge variant="outline">{pass.plan.name}</Badge>
                <Badge variant="outline" className={status.className}>
                  {status.label}
                </Badge>
              </div>
            </div>
            {period && (
              <p className="text-2xl font-bold text-bike-green">
                {formatMoney(period.amount)}
                <span className="text-sm font-normal text-muted-foreground"> / {yearly ? 'an' : 'mois'}</span>
              </p>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {situation(pass)}
          </p>
          <div className="flex flex-wrap gap-2">
            {canShowCode && (
              <Button onClick={() => navigate(`/reservation/${period.reservation_id}/qr`)} className="flex items-center gap-2">
                <QrCode className="w-4 h-4" />
                Voir mon QR code
              </Button>
            )}
            {canCancel && (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="outline" disabled={cancelling === pass.id}>
                    {neverPaid ? 'Annuler la demande' : 'Résilier'}
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>{neverPaid ? 'Annuler cette demande ?' : 'Résilier ce pass ?'}</AlertDialogTitle>
                    <AlertDialogDescription>
                      {neverPaid
                        ? "Aucun paiement n'a été enregistré : la demande est simplement annulée."
                        : pass.ends_at
                          ? `Vous gardez votre place jusqu'au ${day(pass.ends_at)}. Aucun prélèvement n'aura lieu ensuite ; la période en cours n'est pas remboursée.`
                          : "Aucun nouveau prélèvement n'aura lieu."}
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Conserver</AlertDialogCancel>
                    <AlertDialogAction onClick={() => cancel(pass)}>
                      {neverPaid ? 'Annuler la demande' : 'Résilier'}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
          </div>
        </CardContent>
      </Card>
    );
  };

  const open = passes?.filter((p) => OPEN.includes(p.status)) ?? [];
  const closed = passes?.filter((p) => !OPEN.includes(p.status)) ?? [];

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType={userRole || 'user'} />
      <main className="container mx-auto px-4 py-8 space-y-8">
        <div>
          <h1 className="text-4xl font-bold mb-2">Mon pass</h1>
          <p className="text-muted-foreground">Vos abonnements, votre accès et leur résiliation</p>
        </div>

        {authLoading || isLoading ? (
          <div className="flex justify-center py-12" role="status" aria-label="Chargement">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          </div>
        ) : error ? (
          <Card>
            <CardContent className="flex flex-col items-center justify-center py-12 gap-4">
              <AlertCircle className="h-12 w-12 text-destructive" />
              <h2 className="text-xl font-semibold">Chargement impossible</h2>
              <p className="text-muted-foreground text-center">
                {error instanceof ApiError ? error.message : 'Impossible de charger vos pass.'}
              </p>
              <Button variant="outline" onClick={() => refetch()}>
                Réessayer
              </Button>
            </CardContent>
          </Card>
        ) : (
          <>
            {open.length === 0 ? (
              <Card>
                <CardContent className="flex flex-col items-center justify-center py-12">
                  <Ticket className="h-12 w-12 text-muted-foreground mb-4" />
                  <h2 className="text-xl font-semibold mb-2">Aucun pass en cours</h2>
                  <p className="text-muted-foreground mb-6 text-center">
                    Prenez un pass mensuel ou annuel pour garder une place réservée sur un site.
                  </p>
                  <Button onClick={() => navigate('/pass')}>Voir les formules</Button>
                </CardContent>
              </Card>
            ) : (
              <div className="grid gap-6">{open.map(renderPass)}</div>
            )}

            {closed.length > 0 && (
              <section className="space-y-4">
                <h2 className="text-xl font-semibold">Pass terminés</h2>
                <div className="grid gap-6">{closed.map(renderPass)}</div>
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}
