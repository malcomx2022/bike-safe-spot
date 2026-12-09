import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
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
import { api, ApiError } from '@/lib/api';
import type { PassDTO, PassStatus } from '@/lib/apiTypes';
import { cancelNotice, cancelledNotice } from '@/lib/passCancel';
import { withdrawButtonLabel, withdrawNotice, withdrawnNotice } from '@/lib/passWithdrawal';
import { opensNow } from '@/lib/access';
import { formatMoney } from '@/lib/money';

// Stripe.js ne se charge qu'au moment de payer.
const StripePaymentDialog = lazy(() =>
  import('@/components/StripePaymentDialog').then((m) => ({ default: m.StripePaymentDialog })),
);

/** Après un paiement, l'activation suit le webhook Stripe : on relit la liste quelques fois. */
const REFRESH_DELAYS_MS = [2_000, 5_000, 10_000];

const STATUS_LABELS: Record<PassStatus, string> = {
  pending: 'Paiement en attente',
  active: 'Actif',
  past_due: 'Paiement refusé',
  cancelled: 'Résilié',
  expired: 'Expiré',
};
const OPEN: PassStatus[] = ['pending', 'active', 'past_due'];

const day = (iso: string) => format(new Date(iso), 'd MMMM yyyy', { locale: fr });

/** Ce qui se passe à l'échéance, en clair. */
function renewalNotice(p: PassDTO): string | null {
  if (p.status === 'pending') {
    return 'Le pass s’active dès que le paiement est confirmé. Paiement interrompu ? Reprenez-le ici.';
  }
  if (p.status === 'past_due') {
    return 'Le dernier prélèvement a échoué : aucune nouvelle période n’est ouverte. Réglez-le avec une autre carte pour réactiver le pass.';
  }
  if (p.status !== 'active' || !p.ends_at) return null;
  return p.auto_renew
    ? `Renouvelé automatiquement le ${day(p.ends_at)}.`
    : `Se termine le ${day(p.ends_at)}, sans renouvellement.`;
}

/** « Mes pass » (lot B3) : pass en abonnement du cycliste, résiliables à tout moment. */
export default function MyPasses() {
  const { user, loading: authLoading } = useAuth();
  const { toast } = useToast();
  const [passes, setPasses] = useState<PassDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [payment, setPayment] = useState<{ clientSecret: string; publishableKey: string; amount: number } | null>(null);
  const [resuming, setResuming] = useState<string | null>(null);
  const [withdrawing, setWithdrawing] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setPasses(await api.listMyPasses());
    } catch (error) {
      setLoadError(error instanceof ApiError ? error.message : 'Impossible de charger vos pass.');
    } finally {
      setLoading(false);
    }
  }, []);

  /** Relit la liste sans repasser par l'état de chargement (la page reste en place). */
  // Lot C : relectures planifiées après un paiement, annulées si la page est quittée.
  const refreshTimers = useRef<number[]>([]);
  useEffect(() => () => refreshTimers.current.forEach((t) => window.clearTimeout(t)), []);

  const refresh = useCallback(async () => {
    try {
      setPasses(await api.listMyPasses());
    } catch {
      // Une relecture manquée ne remplace pas la liste affichée par une erreur.
    }
  }, []);

  // Dépend de l'identifiant, pas de l'objet : un nouvel objet `user` ne relance pas le chargement.
  const userId = user?.id;
  useEffect(() => {
    if (userId) load();
  }, [userId, load]);

  /** Rouvre le formulaire de carte sur la facture en attente du pass. */
  const resumePayment = async (p: PassDTO) => {
    setResuming(p.id);
    try {
      const res = await api.resumePassPayment(p.id);
      setPayment({ clientSecret: res.client_secret, publishableKey: res.publishable_key, amount: res.amount });
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Paiement indisponible',
        description: error instanceof ApiError ? error.message : 'Réessayez dans un instant.',
      });
      // Le refus dit souvent que l'état a changé (déjà payé, demande expirée) : on le relit.
      refresh();
    } finally {
      setResuming(null);
    }
  };

  const onPaid = () => {
    setPayment(null);
    toast({ title: 'Paiement reçu', description: 'Votre pass s’active dans un instant.' });
    refreshTimers.current.forEach((t) => window.clearTimeout(t));
    refreshTimers.current = REFRESH_DELAYS_MS.map((delay) => window.setTimeout(refresh, delay));
  };

  const cancel = async (p: PassDTO) => {
    try {
      const updated = await api.cancelPass(p.id);
      setPasses((list) => list.map((x) => (x.id === updated.id ? updated : x)));
      toast({ title: 'Pass résilié', description: cancelledNotice(updated) });
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Résiliation impossible',
        description: error instanceof ApiError ? error.message : 'Réessayez dans un instant.',
      });
    }
  };

  /** Lot AM : rétractation (14 jours) ou résiliation L215-1 — le message suit la réponse du serveur. */
  const withdraw = async (p: PassDTO) => {
    setWithdrawing(p.id);
    try {
      const res = await api.withdrawPass(p.id);
      setPasses((list) => list.map((x) => (x.id === res.pass.id ? res.pass : x)));
      toast({ title: res.kind === 'withdrawal' ? 'Rétractation enregistrée' : 'Résiliation enregistrée', description: withdrawnNotice(res) });
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Demande non aboutie',
        description: error instanceof ApiError ? error.message : 'Réessayez dans un instant.',
      });
      refresh();
    } finally {
      setWithdrawing(null);
    }
  };

  if (authLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }
  if (!user) return <Navigate to="/auth" replace />;

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="cyclist" />
      <main id="contenu" className="container mx-auto px-4 py-8 space-y-6">
        <div>
          <h1 className="text-2xl font-bold">Mes pass</h1>
          <p className="text-sm text-muted-foreground">
            Vos abonnements : sans engagement, résiliables à tout moment. Pendant 14 jours après la
            souscription, vous pouvez aussi vous rétracter : le pass s’arrête aussitôt et la part non
            écoulée vous est remboursée.
          </p>
        </div>

        {loadError ? (
          <div className="space-y-3">
            <p role="alert" className="text-destructive">
              {loadError}
            </p>
            <Button variant="outline" onClick={load}>
              Réessayer
            </Button>
          </div>
        ) : loading ? (
          <Loader2 className="w-6 h-6 animate-spin" aria-label="Chargement de vos pass" />
        ) : passes.length === 0 ? (
          <div className="space-y-3">
            <p className="text-muted-foreground">Vous n’avez pas encore de pass.</p>
            <Button asChild>
              <Link to="/pass">Découvrir les pass</Link>
            </Button>
          </div>
        ) : (
          <ul className="space-y-3">
            {passes.map((p) => {
              const notice = renewalNotice(p);
              const cancellable =
                OPEN.includes(p.status) && (p.status !== 'active' || p.auto_renew) && !p.withdrawal?.withdrawn_at;
              // Une demande jamais payée s'annule par « Résilier » : un seul bouton pour elle.
              const withdrawLabel = p.status === 'pending' && !p.withdrawal?.withdrawn_at ? null : withdrawButtonLabel(p);
              return (
                <li key={p.id}>
                  <Card>
                    <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
                      <div className="min-w-0">
                        <CardTitle className="text-lg">{p.plan.name}</CardTitle>
                        <p className="text-sm text-muted-foreground">
                          {p.concierge_services
                            ? `${p.concierge_services.name} · ${p.concierge_services.address}, ${p.concierge_services.city}`
                            : 'Site retiré'}
                        </p>
                      </div>
                      <span className="text-sm font-medium">{STATUS_LABELS[p.status]}</span>
                    </CardHeader>
                    <CardContent className="space-y-3 text-sm">
                      {p.starts_at && p.ends_at && (
                        <p>
                          Période en cours : du {day(p.starts_at)} au {day(p.ends_at)}
                        </p>
                      )}
                      {notice && <p className="text-muted-foreground">{notice}</p>}
                      {p.withdrawal?.available === 'withdrawal' && !p.withdrawal.withdrawn_at && p.withdrawal.ends_at && (
                        <p className="text-muted-foreground">
                          Délai de rétractation : jusqu’au {day(p.withdrawal.ends_at)}.
                        </p>
                      )}
                      {p.access_revoked && (
                        <p className="text-destructive" role="status">
                          L’accès au site est suspendu pour ce pass. Contactez le site ou le support.
                        </p>
                      )}
                      {(p.status === 'pending' || p.status === 'past_due') && (
                        <Button size="sm" className="mr-2" disabled={resuming === p.id} onClick={() => resumePayment(p)}>
                          {p.status === 'pending' ? 'Reprendre le paiement' : 'Régler avec une autre carte'}
                        </Button>
                      )}
                      {opensNow(p) && (
                        <Button asChild size="sm" className="mr-2">
                          <Link to="/acces">Afficher mon accès</Link>
                        </Button>
                      )}
                      {withdrawLabel && (
                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <Button variant="outline" size="sm" className="mr-2" disabled={withdrawing === p.id}>
                              {withdrawLabel}
                            </Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>
                                {p.withdrawal?.available === 'termination' ? 'Résilier ce pass maintenant ?' : 'Vous rétracter de ce pass ?'}
                              </AlertDialogTitle>
                              <AlertDialogDescription>{withdrawNotice(p)}</AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel>Garder mon pass</AlertDialogCancel>
                              <AlertDialogAction onClick={() => withdraw(p)}>
                                {p.withdrawal?.available === 'termination' ? 'Confirmer la résiliation' : 'Confirmer la rétractation'}
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      )}
                      {cancellable && (
                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <Button variant="outline" size="sm">
                              Résilier
                            </Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>Résilier ce pass ?</AlertDialogTitle>
                              <AlertDialogDescription>
                                {cancelNotice(p)}
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel>Garder mon pass</AlertDialogCancel>
                              <AlertDialogAction onClick={() => cancel(p)}>Résilier</AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      )}
                    </CardContent>
                  </Card>
                </li>
              );
            })}
          </ul>
        )}
      </main>
      {payment && (
        <Suspense fallback={null}>
          <StripePaymentDialog
            open
            onOpenChange={(open) => !open && setPayment(null)}
            clientSecret={payment.clientSecret}
            publishableKey={payment.publishableKey}
            amountLabel={formatMoney(payment.amount)}
            description="Réglez votre pass par carte bancaire via Stripe."
            onPaid={onPaid}
          />
        </Suspense>
      )}
    </div>
  );
}
