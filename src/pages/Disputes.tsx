import { useEffect, useState, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import Navigation from '@/components/Navigation';
import MediatorNotice from '@/components/MediatorNotice';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';
import { api, ApiError } from '@/lib/api';
import { AlertTriangle, Loader2, MapPin } from 'lucide-react';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import { formatMoney } from '@/lib/money';
import type { DisputeDTO, ReservationDTO } from '@/lib/apiTypes';
import ListPager from '@/components/ListPager';
import { useStaleGuard } from '@/hooks/useStaleGuard';

const PAGE_SIZE = 20;

const STATUS: Record<string, { label: string; variant: 'destructive' | 'default' | 'secondary' }> = {
  open: { label: 'Ouvert', variant: 'destructive' },
  resolved: { label: 'Résolu', variant: 'default' },
  rejected: { label: 'Rejeté', variant: 'secondary' },
};

/** Repli si le serveur introduit un statut que cette page ne connaît pas encore. */
const statusOf = (status: string) => STATUS[status] ?? { label: status, variant: 'secondary' as const };

/** Une réservation ne peut être contestée qu'une fois payée. */
const DISPUTABLE_PAYMENT_STATUSES = ['paid', 'partially_refunded'];

const reservationLabel = (r: ReservationDTO) =>
  `${r.concierge_services?.name ?? 'Conciergerie'} — ${format(new Date(r.start_date), 'd MMM yyyy', {
    locale: fr,
  })} · ${formatMoney(r.total_amount)}`;

export default function Disputes() {
  const { user, userRole, loading: authLoading } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [disputes, setDisputes] = useState<DisputeDTO[]>([]);
  // L'historique est paginé côté serveur ; les litiges ouverts (peu nombreux) sont
  // chargés à part pour savoir quelles réservations sont encore contestables.
  const [page, setPage] = useState(0);
  const [total, setTotal] = useState(0);
  const [openDisputes, setOpenDisputes] = useState<DisputeDTO[]>([]);
  const [reservations, setReservations] = useState<ReservationDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [resId, setResId] = useState(searchParams.get('reservation') ?? '');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!authLoading && !user) navigate('/auth');
  }, [authLoading, user, navigate]);

  // Un propriétaire n'est jamais `cyclistId` : le scope « mine » lui renverrait
  // toujours une liste vide. Il consulte les litiges visant ses conciergeries.
  const isOwnerView = userRole === 'owner';
  const isAdmin = userRole === 'admin';

  const beginLoad = useStaleGuard();
  const load = useCallback(async () => {
    const stale = beginLoad();
    setLoadError(null);
    try {
      const data = await api.listDisputes(isOwnerView ? 'owner' : 'mine', {
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
      });
      if (stale()) return;
      setDisputes(data.disputes);
      setTotal(data.total);
      // Le propriétaire ne déclare pas de litige : inutile de charger ses
      // réservations pour alimenter un formulaire qu'il ne voit pas.
      if (!isOwnerView) {
        const [open, reservations] = await Promise.all([
          api.listDisputes('mine', { status: 'open', limit: 100 }),
          // Lot J : seules les réservations contestables, filtrées en base — une réservation
          // payée ne sort plus du formulaire parce que d'autres, plus récentes, remplissent la page.
          api.listReservations({ scope: 'mine', payment: 'disputable' }),
        ]);
        if (stale()) return;
        setOpenDisputes(open.disputes);
        setReservations(reservations);
      }
    } catch (error) {
      if (stale()) return;
      // Sans cette distinction, un échec s'affichait comme « Aucun litige ».
      setLoadError(
        error instanceof ApiError ? error.message : 'Impossible de charger les litiges.',
      );
    } finally {
      if (!stale()) setLoading(false);
    }
  }, [isOwnerView, page, beginLoad]);

  // Dépendre de l'identifiant, pas de l'objet `user`.
  const userId = user?.id;
  useEffect(() => {
    if (userId) load();
  }, [userId, load]);

  // Réservations réellement contestables, selon les règles du serveur : payées
  // (remboursement partiel inclus) et sans litige déjà ouvert.
  const openDisputeIds = new Set(openDisputes.map((d) => d.reservation_id));
  const disputable = reservations.filter(
    (r) =>
      DISPUTABLE_PAYMENT_STATUSES.includes(r.payment_status) && !openDisputeIds.has(r.id),
  );

  const submit = async () => {
    if (!resId || reason.trim().length < 5) {
      toast({
        variant: 'destructive',
        title: 'Champs requis',
        description: 'Choisissez une réservation et décrivez le problème (5 caractères minimum).',
      });
      return;
    }
    setSubmitting(true);
    try {
      await api.createDispute({ reservation_id: resId.trim(), reason: reason.trim() });
      toast({ title: 'Litige déclaré', description: 'Un administrateur examinera votre demande.' });
      setResId('');
      setReason('');
      await load();
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Erreur',
        description: error instanceof ApiError ? error.message : 'Impossible de déclarer le litige',
      });
    } finally {
      setSubmitting(false);
    }
  };

  if (authLoading || loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType={(userRole as string) || 'user'} />
      <main id="contenu" className="max-w-4xl mx-auto p-6 space-y-6">
        <div className="flex items-center gap-3">
          <AlertTriangle className="w-7 h-7 text-bike-orange" />
          <h1 className="text-3xl font-bold">Litiges</h1>
        </div>

        {isAdmin ? (
          <Card>
            <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4">
              <p className="text-muted-foreground">
                La gestion et la résolution des litiges se font depuis l'espace d'administration.
              </p>
              <Button variant="outline" onClick={() => navigate('/admin/disputes')}>
                Ouvrir la gestion des litiges
              </Button>
            </CardContent>
          </Card>
        ) : isOwnerView ? (
          <p className="text-muted-foreground">
            Les litiges ouverts par vos clients sur vos conciergeries. Leur résolution,
            et l'éventuel remboursement, relèvent de l'équipe BikeConciergerie.
          </p>
        ) : (
        <Card>
          <CardHeader>
            <CardTitle>Déclarer un litige</CardTitle>
            <CardDescription>
              Contestez une réservation payée. Un administrateur examinera votre demande et
              décidera d'un éventuel remboursement.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="res-id">Réservation concernée</Label>
              {disputable.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Aucune réservation contestable pour le moment : seule une réservation payée,
                  sans litige déjà ouvert, peut l'être.
                </p>
              ) : (
                <Select value={resId} onValueChange={setResId}>
                  <SelectTrigger id="res-id" aria-label="Réservation concernée">
                    <SelectValue placeholder="Choisir une réservation" />
                  </SelectTrigger>
                  <SelectContent>
                    {disputable.map((r) => (
                      <SelectItem key={r.id} value={r.id}>
                        {reservationLabel(r)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
            <div className="space-y-1">
              <Label htmlFor="reason">Motif</Label>
              <Textarea id="reason" placeholder="Décrivez le problème…" value={reason} onChange={(e) => setReason(e.target.value)} rows={4} />
            </div>
            <Button onClick={submit} disabled={submitting || disputable.length === 0}>
              {submitting && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              Envoyer
            </Button>
          </CardContent>
        </Card>
        )}

        {/* Lot AK (D7) : recours au médiateur après une réclamation restée sans solution. */}
        {!isAdmin && !isOwnerView && <MediatorNotice />}

        <div>
          <h2 className="text-xl font-semibold mb-3">
            {isOwnerView ? 'Litiges sur mes conciergeries' : 'Historique'} ({total})
          </h2>
          <div className="grid gap-3">
            {loadError ? (
              <div className="space-y-3">
                <p className="text-muted-foreground">{loadError}</p>
                <Button variant="outline" onClick={load}>
                  Réessayer
                </Button>
              </div>
            ) : (
              disputes.length === 0 && <p className="text-muted-foreground">Aucun litige.</p>
            )}
            {disputes.map((d) => {
              const s = statusOf(d.status);
              const r = d.reservations;
              return (
                <Card key={d.id}>
                  <CardContent className="p-4 flex justify-between items-start gap-4">
                    <div className="flex-1">
                      {/* Le litige portait jusqu'ici un identifiant tronqué et rien
                          d'autre : un propriétaire ne savait pas quelle conciergerie
                          était concernée. */}
                      <p className="font-medium">
                        {r?.concierge_services?.name ?? `Réservation #${d.reservation_id.slice(0, 8)}`}
                      </p>
                      {r?.concierge_services && (
                        <p className="flex items-center gap-1 text-sm text-muted-foreground">
                          <MapPin className="w-3 h-3" />
                          {r.concierge_services.address}, {r.concierge_services.city}
                        </p>
                      )}
                      {r && (
                        <p className="text-sm text-muted-foreground mt-1">
                          Du {format(new Date(r.start_date), "d MMM yyyy 'à' HH:mm", { locale: fr })} au{' '}
                          {format(new Date(r.end_date), "d MMM yyyy 'à' HH:mm", { locale: fr })} ·{' '}
                          {formatMoney(r.total_amount)}
                        </p>
                      )}
                      <p className="mt-2">{d.reason}</p>
                      <p className="text-xs text-muted-foreground mt-2">
                        Déclaré le {format(new Date(d.created_at), "d MMM yyyy 'à' HH:mm", { locale: fr })}
                      </p>
                      {d.status !== 'open' && d.resolution && (
                        <p className="text-sm mt-2">
                          <span className="text-muted-foreground">Réponse : </span>
                          {d.resolution}
                        </p>
                      )}
                      {d.status === 'resolved' && d.refund_amount != null && d.refund_amount > 0 && (
                        <p className="text-sm text-bike-green mt-1">
                          Remboursement : {formatMoney(d.refund_amount)}
                        </p>
                      )}
                    </div>
                    <Badge variant={s.variant}>{s.label}</Badge>
                  </CardContent>
                </Card>
              );
            })}
            {!loadError && (
              <ListPager page={page} pageSize={PAGE_SIZE} total={total} onPageChange={setPage} />
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
