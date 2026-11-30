import { useCallback, useEffect, useState } from 'react';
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
import { opensNow } from '@/lib/access';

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
  if (p.status === 'pending') return 'Le pass s’active dès que le paiement est confirmé.';
  if (p.status === 'past_due') return 'Le dernier prélèvement a échoué : aucune nouvelle période n’est ouverte.';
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

  // Dépend de l'identifiant, pas de l'objet : un nouvel objet `user` ne relance pas le chargement.
  const userId = user?.id;
  useEffect(() => {
    if (userId) load();
  }, [userId, load]);

  const cancel = async (p: PassDTO) => {
    try {
      const updated = await api.cancelPass(p.id);
      setPasses((list) => list.map((x) => (x.id === updated.id ? updated : x)));
      toast({
        title: 'Pass résilié',
        description:
          updated.status === 'cancelled' || !updated.ends_at
            ? 'Aucun prélèvement ne sera effectué.'
            : `Il reste valable jusqu’au ${day(updated.ends_at)}.`,
      });
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Résiliation impossible',
        description: error instanceof ApiError ? error.message : 'Réessayez dans un instant.',
      });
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
      <main className="container mx-auto px-4 py-8 space-y-6">
        <div>
          <h1 className="text-2xl font-bold">Mes pass</h1>
          <p className="text-sm text-muted-foreground">
            Vos abonnements : sans engagement, résiliables à tout moment.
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
              const cancellable = OPEN.includes(p.status) && (p.status !== 'active' || p.auto_renew);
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
                      {opensNow(p) && (
                        <Button asChild size="sm" className="mr-2">
                          <Link to="/acces">Afficher mon accès</Link>
                        </Button>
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
                                {p.status === 'active'
                                  ? 'Il reste valable jusqu’à la fin de la période payée, puis n’est plus prélevé.'
                                  : 'Le pass est annulé tout de suite, sans prélèvement.'}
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
    </div>
  );
}
