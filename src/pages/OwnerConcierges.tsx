import { useEffect, useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { useApprovalStream } from '@/hooks/useApprovalStream';
import { Navigate, useNavigate } from 'react-router-dom';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Loader2, Plus, MapPin, Users, Euro, Edit, Eye, Power, RotateCcw } from 'lucide-react';
import { api, ApiError, assetUrl } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';
import { formatMoney } from '@/lib/money';
import {
  CONCIERGE_STATE_HINTS,
  conciergeState,
  conciergeStateClass,
  conciergeStateLabel,
} from '@/lib/conciergeStatus';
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
import type { ConciergeDTO } from '@/lib/apiTypes';

export default function OwnerConcierges() {
  const { user, userRole, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [concierges, setConcierges] = useState<ConciergeDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Un identifiant par carte : sans cela, agir sur une fiche mettrait toutes
  // les autres en attente.
  const [busyId, setBusyId] = useState<string | null>(null);

  // Dépendre de l'identifiant, pas de l'objet `user` : une nouvelle référence à
  // chaque rendu relancerait le chargement en boucle.
  const userId = user?.id;
  useEffect(() => {
    if (userId && userRole === 'owner') {
      fetchOwnerConcierges();
    }
  }, [userId, userRole]);

  // Live-update the status badges when an admin approves/rejects one of my concierges.
  useApprovalStream(() => {
    fetchOwnerConcierges();
  }, Boolean(user) && userRole === 'owner');

  const fetchOwnerConcierges = async () => {
    setLoadError(null);
    try {
      const data = await api.listMyConcierges();
      setConcierges(data || []);
    } catch (error) {
      // Un toast seul laissait « Créez votre première conciergerie » à l'écran :
      // un propriétaire installé lisait qu'il n'en avait aucune.
      setConcierges([]);
      setLoadError(
        error instanceof ApiError ? error.message : "Impossible de charger vos conciergeries",
      );
    } finally {
      setLoading(false);
    }
  };

  const toggleActiveStatus = async (conciergeId: string, currentStatus: boolean) => {
    setBusyId(conciergeId);
    try {
      await api.updateConcierge(conciergeId, { is_active: !currentStatus });
      toast({
        title: !currentStatus ? 'Conciergerie activée' : 'Conciergerie désactivée',
        description: !currentStatus
          ? 'Elle réapparaît dans les recherches si elle est validée.'
          : 'Elle est retirée des recherches ; les réservations en cours ne sont pas annulées.',
      });
      await fetchOwnerConcierges();
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Erreur",
        description: error instanceof ApiError ? error.message : "Impossible de modifier le statut",
      });
    } finally {
      setBusyId(null);
    }
  };

  const resubmit = async (conciergeId: string) => {
    setBusyId(conciergeId);
    try {
      await api.resubmitConcierge(conciergeId);
      toast({
        title: 'Conciergerie soumise à nouveau',
        description: 'Notre équipe va la réexaminer.',
      });
      await fetchOwnerConcierges();
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Erreur",
        description: error instanceof ApiError ? error.message : "Impossible de soumettre à nouveau",
      });
    } finally {
      setBusyId(null);
    }
  };

  if (authLoading || loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }

  if (!user || userRole !== 'owner') {
    return <Navigate to="/" replace />;
  }

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="owner" />
      <main id="contenu" className="container mx-auto px-4 py-8">
        <div className="flex justify-between items-center mb-8">
          <div>
            <h1 className="text-4xl font-bold mb-2">Mes Conciergeries</h1>
            <p className="text-muted-foreground">Gérez vos espaces de stationnement vélo</p>
          </div>
          <Button 
            onClick={() => navigate('/owner/concierge/new')}
            className="flex items-center gap-2"
          >
            <Plus className="w-4 h-4" />
            Nouvelle Conciergerie
          </Button>
        </div>

        {loadError ? (
          <Card>
            <CardContent className="flex flex-col items-center justify-center py-12 gap-4">
              <MapPin className="h-12 w-12 text-destructive" />
              <h2 className="text-xl font-semibold">Chargement impossible</h2>
              <p className="text-muted-foreground text-center max-w-md">{loadError}</p>
              <Button variant="outline" onClick={() => { setLoading(true); fetchOwnerConcierges(); }}>
                Réessayer
              </Button>
            </CardContent>
          </Card>
        ) : concierges.length === 0 ? (
          <Card>
            <CardContent className="flex flex-col items-center justify-center py-12">
              <MapPin className="h-12 w-12 text-muted-foreground mb-4" />
              <h2 className="text-xl font-semibold mb-2">Aucune conciergerie</h2>
              <p className="text-muted-foreground mb-6 text-center max-w-md">
                Créez votre première conciergerie pour commencer à accueillir des cyclistes
              </p>
              <Button onClick={() => navigate('/owner/concierge/new')}>
                <Plus className="w-4 h-4 mr-2" />
                Créer ma première conciergerie
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {concierges.map((concierge) => (
              <Card key={concierge.id} className="overflow-hidden hover:shadow-lg transition-shadow">
                <div className="relative h-48 bg-gradient-to-br from-bike-green/20 to-bike-blue/20">
                  {concierge.images && concierge.images.length > 0 ? (
                    <img
                      src={assetUrl(concierge.images[0])}
                      alt={concierge.name}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="flex items-center justify-center h-full">
                      <MapPin className="w-16 h-16 text-muted-foreground/50" />
                    </div>
                  )}
                  <div className="absolute top-3 right-3">
                    <Badge variant="outline" className={conciergeStateClass(concierge)}>
                      {conciergeStateLabel(concierge)}
                    </Badge>
                  </div>
                </div>
                <CardHeader>
                  <CardTitle className="line-clamp-1">{concierge.name}</CardTitle>
                  <CardDescription className="flex items-center gap-1">
                    <MapPin className="w-3 h-3" />
                    {concierge.address}, {concierge.city}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid grid-cols-2 gap-3 text-sm">
                    <div className="flex items-center gap-2">
                      <Users className="w-4 h-4 text-muted-foreground" />
                      <span>{concierge.capacity} places</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Euro className="w-4 h-4 text-muted-foreground" />
                      <span>{formatMoney(concierge.hourly_rate)}/h</span>
                    </div>
                  </div>

                  <p className="text-xs text-muted-foreground">
                    {CONCIERGE_STATE_HINTS[conciergeState(concierge)]}
                  </p>

                  {/* Annulations répétées (§ 7.3) : procédure ou suspension en cours. */}
                  {concierge.suspended_until && new Date(concierge.suspended_until) > new Date() ? (
                    <div className="rounded-md border border-destructive/20 bg-destructive/10 p-3 space-y-1" role="note">
                      <p className="text-sm font-medium text-destructive">
                        Nouvelles réservations suspendues jusqu'au{' '}
                        {new Date(concierge.suspended_until).toLocaleDateString('fr-FR')}
                      </p>
                      {concierge.suspension_reason && (
                        <p className="text-xs text-muted-foreground">Motif : {concierge.suspension_reason}</p>
                      )}
                      <p className="text-xs text-muted-foreground">
                        Les réservations déjà payées sont maintenues. Pour contester, répondez à l'email reçu.
                      </p>
                    </div>
                  ) : concierge.sanction_notice_at ? (
                    <div className="rounded-md border border-amber-300 bg-amber-50 p-3 space-y-1 dark:bg-amber-950/30" role="note">
                      <p className="text-sm font-medium">Procédure ouverte : annulations répétées</p>
                      <p className="text-xs text-muted-foreground">
                        Vous pouvez présenter vos observations jusqu'au{' '}
                        {new Date(new Date(concierge.sanction_notice_at).getTime() + 7 * 86_400_000).toLocaleDateString('fr-FR')}
                        {' '}en répondant à l'email reçu. Aucune décision n'est prise avant.
                      </p>
                    </div>
                  ) : null}

                  {conciergeState(concierge) === 'rejected' && (
                    <div className="rounded-md border border-destructive/20 bg-destructive/10 p-3 space-y-2">
                      <p className="text-sm font-medium text-destructive">Motif du refus</p>
                      <p className="text-xs text-muted-foreground">
                        {concierge.rejection_reason || 'Aucun motif précisé.'}
                      </p>
                      <Button
                        size="sm"
                        variant="outline"
                        className="w-full"
                        disabled={busyId === concierge.id}
                        onClick={() => resubmit(concierge.id)}
                      >
                        <RotateCcw className="w-3 h-3 mr-1" />
                        Soumettre à nouveau
                      </Button>
                    </div>
                  )}

                  {concierge.amenities && concierge.amenities.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {concierge.amenities.slice(0, 3).map((amenity, index) => (
                        <Badge key={index} variant="outline" className="text-xs">
                          {amenity}
                        </Badge>
                      ))}
                      {concierge.amenities.length > 3 && (
                        <Badge variant="outline" className="text-xs">
                          +{concierge.amenities.length - 3}
                        </Badge>
                      )}
                    </div>
                  )}

                  <div className="flex gap-2 pt-2">
                    <Button
                      variant="outline"
                      size="sm"
                      className="flex-1"
                      onClick={() => navigate(`/owner/concierge/${concierge.id}`)}
                    >
                      <Eye className="w-3 h-3 mr-1" />
                      Voir
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="flex-1"
                      onClick={() => navigate(`/owner/concierge/${concierge.id}/edit`)}
                    >
                      <Edit className="w-3 h-3 mr-1" />
                      Modifier
                    </Button>
                    {concierge.is_active ? (
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={busyId === concierge.id}
                            aria-label={`Désactiver ${concierge.name}`}
                          >
                            <Power className="w-3 h-3" />
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Désactiver cette conciergerie ?</AlertDialogTitle>
                            <AlertDialogDescription>
                              Elle disparaîtra des recherches et ne pourra plus être réservée. Les
                              réservations déjà enregistrées ne sont pas annulées. Vous pourrez la
                              réactiver à tout moment.
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Conserver en ligne</AlertDialogCancel>
                            <AlertDialogAction onClick={() => toggleActiveStatus(concierge.id, true)}>
                              Désactiver
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    ) : (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busyId === concierge.id}
                        aria-label={`Activer ${concierge.name}`}
                        onClick={() => toggleActiveStatus(concierge.id, false)}
                      >
                        <Power className="w-3 h-3" />
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
