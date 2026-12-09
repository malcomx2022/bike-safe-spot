import { useCallback, useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import Navigation from '@/components/Navigation';
import AdminSanctionsCard from '@/components/AdminSanctionsCard';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';
import { useApprovalStream } from '@/hooks/useApprovalStream';
import { api, ApiError, assetUrl } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import type { AdminConciergeDTO, AdminConciergesDTO } from '@/lib/apiTypes';
import {
  Loader2,
  MapPin,
  Users,
  CheckCircle,
  XCircle,
  Clock,
  Search,
  RotateCcw,
  EyeOff,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import { useStaleGuard } from '@/hooks/useStaleGuard';

const PAGE_SIZE = 20;
/** Aligné sur la contrainte du serveur : un motif trop court n'aide personne. */
const MIN_REASON = 10;

const TABS = [
  { value: 'pending', label: 'En attente' },
  { value: 'approved', label: 'Approuvées' },
  { value: 'rejected', label: 'Refusées' },
  // Lot AI (F4) : une fiche fermée n'est plus à modérer ; elle a son onglet.
  { value: 'closed', label: 'Fermées' },
  { value: 'all', label: 'Toutes' },
] as const;

const STATUS_BADGE: Record<string, { label: string; variant: 'default' | 'secondary' | 'destructive' }> = {
  pending: { label: 'En attente', variant: 'secondary' },
  approved: { label: 'Approuvée', variant: 'default' },
  rejected: { label: 'Refusée', variant: 'destructive' },
};

function StatusBadge({ status }: { status: string }) {
  const meta = STATUS_BADGE[status];
  if (!meta) return <Badge variant="outline">{status}</Badge>;
  const Icon = status === 'approved' ? CheckCircle : status === 'rejected' ? XCircle : Clock;
  return (
    <Badge variant={meta.variant} className="flex items-center gap-1">
      <Icon className="w-3 h-3" />
      {meta.label}
    </Badge>
  );
}

export default function AdminConcierges() {
  const { user, userRole, loading: authLoading } = useAuth();
  const { toast } = useToast();
  const [data, setData] = useState<AdminConciergesDTO | null>(null);
  const [status, setStatus] = useState<string>('pending');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Une action porte sur une fiche : un drapeau global faisait tourner le
  // spinner et désactivait les boutons de toutes les cartes à la fois.
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<AdminConciergeDTO | null>(null);
  const [reason, setReason] = useState('');

  const beginLoad = useStaleGuard();
  const load = useCallback(
    async (params: { status: string; q: string; offset: number }) => {
      const stale = beginLoad();
      setLoading(true);
      setLoadError(null);
      try {
        const res = await api.listConciergesAdmin({
          status: params.status === 'all' ? undefined : params.status,
          q: params.q || undefined,
          limit: PAGE_SIZE,
          offset: params.offset,
        });
        if (stale()) return;
        setData(res);
      } catch (error) {
        if (stale()) return;
        // L'échec se lisait « Aucune conciergerie » : une file de validation en
        // panne était indiscernable d'une file vide.
        setLoadError(
          error instanceof ApiError ? error.message : 'Impossible de charger les conciergeries.',
        );
      } finally {
        if (!stale()) setLoading(false);
      }
    },
    [beginLoad],
  );

  // La recherche part quand la frappe s'arrête : un appel par caractère saturerait
  // la route pour rien.
  useEffect(() => {
    const id = setTimeout(() => {
      setPage(0);
      setQuery(search.trim());
    }, 300);
    return () => clearTimeout(id);
  }, [search]);

  const userId = user?.id;
  useEffect(() => {
    if (!userId || userRole !== 'admin') return;
    load({ status, q: query, offset: page * PAGE_SIZE });
  }, [userId, userRole, status, query, page, load]);

  // Rafraîchit la file quand un statut change ailleurs (nouvelle soumission,
  // décision prise depuis une autre session admin).
  useApprovalStream(() => {
    if (userId && userRole === 'admin') load({ status, q: query, offset: page * PAGE_SIZE });
  }, Boolean(userId) && userRole === 'admin');

  if (authLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }
  if (!user || userRole !== 'admin') return <Navigate to="/" replace />;

  const refresh = () => load({ status, q: query, offset: page * PAGE_SIZE });

  const fail = (error: unknown, fallback: string) =>
    toast({
      variant: 'destructive',
      title: 'Erreur',
      description: error instanceof ApiError ? error.message : fallback,
    });

  const approve = async (concierge: AdminConciergeDTO) => {
    setBusyId(concierge.id);
    try {
      await api.approveConcierge(concierge.id);
      toast({
        title: 'Conciergerie approuvée',
        description: `${concierge.name} est visible des cyclistes ; le propriétaire reçoit un email.`,
      });
      await refresh();
    } catch (error) {
      fail(error, "Impossible d'approuver la conciergerie");
    } finally {
      setBusyId(null);
    }
  };

  const reject = async () => {
    if (!rejecting) return;
    setBusyId(rejecting.id);
    try {
      await api.rejectConcierge(rejecting.id, reason.trim());
      toast({
        title: 'Conciergerie refusée',
        description: `Le motif a été envoyé par email à ${rejecting.profiles?.email ?? 'son propriétaire'}.`,
      });
      closeReject();
      await refresh();
    } catch (error) {
      fail(error, 'Impossible de refuser la conciergerie');
    } finally {
      setBusyId(null);
    }
  };

  const resubmit = async (concierge: AdminConciergeDTO) => {
    setBusyId(concierge.id);
    try {
      await api.resubmitConcierge(concierge.id);
      toast({
        title: 'Fiche remise en file',
        description: `${concierge.name} repasse en attente de validation.`,
      });
      await refresh();
    } catch (error) {
      fail(error, 'Impossible de remettre la fiche en file');
    } finally {
      setBusyId(null);
    }
  };

  // Le motif était conservé à la fermeture : on ouvrait la fiche suivante avec
  // le motif de la précédente déjà saisi, prêt à être confirmé.
  const closeReject = () => {
    setRejecting(null);
    setReason('');
  };

  const openReject = (concierge: AdminConciergeDTO) => {
    setReason('');
    setRejecting(concierge);
  };

  const total = data?.total ?? 0;
  const counts = data?.counts ?? { pending: 0, approved: 0, rejected: 0, closed: 0 };
  const allCount = counts.pending + counts.approved + counts.rejected + (counts.closed ?? 0);
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const concierges = data?.concierges ?? [];

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="admin" />
      <main id="contenu" className="container mx-auto px-4 py-8">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-4xl font-bold mb-1">Conciergeries</h1>
            <p className="text-muted-foreground">
              File de validation des fiches proposées par les propriétaires
            </p>
          </div>
          {loading && <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />}
        </div>

        <AdminSanctionsCard />

        <div className="grid grid-cols-2 md:grid-cols-5 gap-4 mb-6">
          {TABS.map((tab) => {
            const value =
              tab.value === 'all' ? allCount : counts[tab.value as keyof typeof counts] ?? 0;
            const active = status === tab.value;
            return (
              <Card
                key={tab.value}
                role="button"
                tabIndex={0}
                aria-pressed={active}
                // Les trois compteurs n'étaient pas cliquables et la route
                // acceptait pourtant `?status=` depuis toujours.
                onClick={() => {
                  setPage(0);
                  setStatus(tab.value);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setPage(0);
                    setStatus(tab.value);
                  }
                }}
                className={`cursor-pointer transition-colors hover:bg-accent/50 ${
                  active ? 'ring-2 ring-primary' : ''
                }`}
              >
                <CardHeader className="pb-3">
                  <CardDescription>{tab.label}</CardDescription>
                  <CardTitle className="text-3xl">{value}</CardTitle>
                </CardHeader>
              </Card>
            );
          })}
        </div>

        <Card className="mb-6">
          <CardContent className="flex flex-wrap items-end gap-4 p-4">
            <div className="space-y-1 flex-1 min-w-64">
              <Label htmlFor="concierge-search">Rechercher</Label>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input
                  id="concierge-search"
                  className="pl-9"
                  placeholder="Nom ou ville"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
            </div>
            <p className="text-sm text-muted-foreground">
              {total === 0
                ? 'Aucune fiche'
                : `${total} fiche${total > 1 ? 's' : ''} — page ${page + 1} sur ${pageCount}`}
            </p>
          </CardContent>
        </Card>

        {loadError ? (
          <div className="text-center py-20 space-y-4">
            <p className="text-muted-foreground">{loadError}</p>
            <Button variant="outline" onClick={refresh}>
              Réessayer
            </Button>
          </div>
        ) : !data ? (
          <div className="flex justify-center py-20">
            <Loader2 className="w-8 h-8 animate-spin" />
          </div>
        ) : concierges.length === 0 ? (
          <Card>
            <CardContent className="flex flex-col items-center justify-center py-12">
              <MapPin className="h-12 w-12 text-muted-foreground mb-4" />
              <h2 className="text-xl font-semibold mb-2">Aucune conciergerie</h2>
              <p className="text-muted-foreground text-center max-w-md">
                {query || status !== 'all'
                  ? 'Aucune fiche ne correspond à ce filtre.'
                  : 'Aucune fiche n’a encore été soumise.'}
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-4">
            {concierges.map((concierge) => {
              const busy = busyId === concierge.id;
              const noCoordinates = concierge.latitude == null || concierge.longitude == null;
              return (
                <Card key={concierge.id}>
                  <CardHeader>
                    <div className="flex flex-wrap justify-between items-start gap-3">
                      <div>
                        <CardTitle>{concierge.name}</CardTitle>
                        <CardDescription className="flex items-center gap-1 mt-1">
                          <MapPin className="w-3 h-3" />
                          {concierge.address}, {concierge.city} {concierge.postal_code}
                        </CardDescription>
                        <p className="text-sm text-muted-foreground mt-2">
                          {/* Le propriétaire n'était pas renvoyé par l'API : la
                              page plantait ici. Il reste facultatif — un compte
                              effacé (RGPD) n'a plus de profil. */}
                          Propriétaire : {concierge.profiles?.full_name ?? 'Compte supprimé'}
                          {concierge.profiles?.email && (
                            <>
                              {' ('}
                              <a
                                className="underline hover:text-foreground"
                                href={`mailto:${concierge.profiles.email}`}
                              >
                                {concierge.profiles.email}
                              </a>
                              {')'}
                            </>
                          )}
                        </p>
                        <p className="text-xs text-muted-foreground mt-1">
                          Soumise le{' '}
                          {format(new Date(concierge.created_at), 'dd/MM/yyyy à HH:mm', { locale: fr })}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {concierge.deleted_at ? (
                          <Badge variant="outline">Fermée</Badge>
                        ) : (
                          <StatusBadge status={concierge.approval_status} />
                        )}
                        {/* Une fiche approuvée mais désactivée s'affichait comme
                            visible des cyclistes, alors qu'elle ne l'est pas. */}
                        {!concierge.is_active && (
                          <Badge variant="outline" className="flex items-center gap-1">
                            <EyeOff className="w-3 h-3" />
                            Hors ligne
                          </Badge>
                        )}
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {concierge.description && <p className="text-sm">{concierge.description}</p>}

                    {noCoordinates && (
                      <div className="flex items-start gap-2 rounded-md border border-bike-orange/30 bg-bike-orange/10 p-3 text-sm">
                        <AlertTriangle className="w-4 h-4 mt-0.5 text-bike-orange shrink-0" />
                        <span>
                          Coordonnées manquantes : la fiche ne peut pas être placée sur la carte.
                        </span>
                      </div>
                    )}

                    <div className="grid grid-cols-2 md:grid-cols-3 gap-3 text-sm">
                      <div className="flex items-center gap-2">
                        <Users className="w-4 h-4 text-muted-foreground" />
                        <span>{concierge.capacity} places</span>
                      </div>
                      <div className="text-muted-foreground">
                        {formatMoney(concierge.hourly_rate)} / heure
                      </div>
                      <div className="text-muted-foreground">
                        {formatMoney(concierge.daily_rate)} / jour
                      </div>
                    </div>

                    {concierge.amenities.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {concierge.amenities.map((amenity) => (
                          <Badge key={amenity} variant="outline">
                            {amenity}
                          </Badge>
                        ))}
                      </div>
                    )}

                    {/* On approuvait sans jamais voir les photos envoyées par le
                        propriétaire — c'est pourtant ce que verront les cyclistes. */}
                    {concierge.images.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {concierge.images.map((image) => (
                          <a
                            key={image}
                            href={assetUrl(image)}
                            target="_blank"
                            rel="noreferrer"
                            className="block"
                          >
                            <img
                              src={assetUrl(image)}
                              alt={`Photo de ${concierge.name}`}
                              loading="lazy"
                              className="h-24 w-32 rounded-md border object-cover"
                            />
                          </a>
                        ))}
                      </div>
                    )}

                    {concierge.approval_status === 'rejected' && concierge.rejection_reason && (
                      <div className="bg-destructive/10 border border-destructive/20 rounded-md p-3">
                        <p className="text-sm font-medium text-destructive">Motif du refus :</p>
                        <p className="text-sm text-muted-foreground mt-1">
                          {concierge.rejection_reason}
                        </p>
                      </div>
                    )}

                    {concierge.approval_status === 'pending' && !concierge.deleted_at && (
                      <div className="flex gap-2 pt-2">
                        <Button onClick={() => approve(concierge)} disabled={busy} className="flex-1">
                          {busy ? (
                            <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                          ) : (
                            <CheckCircle className="w-4 h-4 mr-2" />
                          )}
                          Approuver
                        </Button>
                        <Button
                          variant="destructive"
                          onClick={() => openReject(concierge)}
                          disabled={busy}
                          className="flex-1"
                        >
                          <XCircle className="w-4 h-4 mr-2" />
                          Refuser
                        </Button>
                      </div>
                    )}

                    {concierge.approval_status === 'rejected' && !concierge.deleted_at && (
                      // La route existait et autorisait l'admin ; sans bouton, un
                      // refus était sans retour depuis cet écran.
                      <Button
                        variant="outline"
                        onClick={() => resubmit(concierge)}
                        disabled={busy}
                        className="flex items-center gap-2"
                      >
                        {busy ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <RotateCcw className="w-4 h-4" />
                        )}
                        Remettre en file
                      </Button>
                    )}
                  </CardContent>
                </Card>
              );
            })}

            {pageCount > 1 && (
              <div className="flex items-center justify-between pt-2">
                <Button
                  variant="outline"
                  size="sm"
                  aria-label="Page précédente"
                  disabled={page === 0 || loading}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                >
                  <ChevronLeft className="w-4 h-4" />
                </Button>
                <span className="text-sm text-muted-foreground">
                  Page {page + 1} sur {pageCount}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  aria-label="Page suivante"
                  disabled={page + 1 >= pageCount || loading}
                  onClick={() => setPage((p) => p + 1)}
                >
                  <ChevronRight className="w-4 h-4" />
                </Button>
              </div>
            )}
          </div>
        )}
      </main>

      <Dialog open={!!rejecting} onOpenChange={(open) => !open && closeReject()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Refuser {rejecting?.name}</DialogTitle>
            <DialogDescription>
              Le motif est envoyé par email au propriétaire : il lui indique quoi corriger avant de
              soumettre à nouveau la fiche.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label htmlFor="rejection_reason">Motif du refus *</Label>
              <Textarea
                id="rejection_reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Ex : l'adresse ne comporte pas de numéro de rue, impossible de localiser l'accès."
                rows={4}
                className="mt-2"
              />
              <p className="text-xs text-muted-foreground mt-1">
                {MIN_REASON} caractères minimum.
              </p>
            </div>
            <div className="flex gap-2">
              <Button
                variant="destructive"
                onClick={reject}
                disabled={reason.trim().length < MIN_REASON || busyId === rejecting?.id}
                className="flex-1"
              >
                {busyId === rejecting?.id ? (
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                ) : (
                  <XCircle className="w-4 h-4 mr-2" />
                )}
                Confirmer le refus
              </Button>
              <Button variant="outline" onClick={closeReject} disabled={busyId === rejecting?.id}>
                Annuler
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
