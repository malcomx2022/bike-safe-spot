import { useCallback, useEffect, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import PayoutAccountCard from '@/components/PayoutAccountCard';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';
import { api, ApiError, saveBlob } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { commissionStatus } from '@/lib/commissionStatus';
import type { OwnerCommissionsDTO, PayoutDTO } from '@/lib/apiTypes';
import {
  Loader2,
  Wallet,
  Clock,
  CheckCircle,
  Undo2,
  Download,
  FileText,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  X,
} from 'lucide-react';
import HostPenaltiesCard from '@/components/HostPenaltiesCard';
import ListPager from '@/components/ListPager';
import { useStaleGuard } from '@/hooks/useStaleGuard';
import { paidByCyclist } from '@/lib/paidAmount';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';

const PAGE_SIZE = 20;
/** Lots de reversement par page (lot C : paginés côté serveur). */
const PAYOUTS_PAGE_SIZE = 10;

const PAYOUT_STATUS: Record<string, { label: string; variant: 'default' | 'secondary' | 'destructive' | 'outline' }> = {
  pending: { label: 'En préparation', variant: 'outline' },
  processing: { label: 'Virement en cours', variant: 'secondary' },
  paid: { label: 'Versé', variant: 'default' },
  failed: { label: 'Échec', variant: 'destructive' },
  cancelled: { label: 'Annulé', variant: 'secondary' },
};

export default function OwnerCommissions() {
  const { user, userRole, loading: authLoading } = useAuth();
  const { toast } = useToast();
  const [data, setData] = useState<OwnerCommissionsDTO | null>(null);
  const [payouts, setPayouts] = useState<PayoutDTO[]>([]);
  const [payoutTotal, setPayoutTotal] = useState(0);
  const [payoutPage, setPayoutPage] = useState(0);
  const [payoutError, setPayoutError] = useState<string | null>(null);
  // Le classement par conciergerie de l'écran Statistiques renvoie ici avec
  // `?concierge=` : le filtre est repris tel quel, et retirable.
  const [searchParams, setSearchParams] = useSearchParams();
  const conciergeId = searchParams.get('concierge') ?? '';
  const conciergeName = searchParams.get('nom') ?? '';
  const [status, setStatus] = useState('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [bordereauId, setBordereauId] = useState<string | null>(null);

  const filters = {
    status: status === 'all' ? undefined : status,
    concierge_id: conciergeId || undefined,
    from: from || undefined,
    // Une date de fin s'entend inclusive : « au 31/08 » excluait sinon toute la
    // journée du 31.
    to: to ? `${to}T23:59:59.999Z` : undefined,
  };

  // Lot O : un filtre ou une page quittés ne remplacent pas la vue affichée (réponse lente
  // de l'ancienne période arrivée après la nouvelle) — même garde que les autres listes.
  const beginLoad = useStaleGuard();
  const beginPayoutsLoad = useStaleGuard();
  const load = useCallback(async (params: typeof filters, offset: number) => {
    const stale = beginLoad();
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api.myCommissions({ ...params, limit: PAGE_SIZE, offset });
      if (stale()) return;
      setData(res);
    } catch (error) {
      if (stale()) return;
      // Le hook exposait déjà cette erreur, la page ne la lisait pas : un échec
      // de chargement s'affichait « Aucun paiement enregistré », totaux à zéro.
      setLoadError(
        error instanceof ApiError ? error.message : 'Impossible de charger vos revenus.',
      );
    } finally {
      if (!stale()) setLoading(false);
    }
  }, [beginLoad]);

  // Les lots ont leur propre pagination : changer de page ici ne recharge pas les commissions.
  const loadPayouts = useCallback(async (offset: number) => {
    const stale = beginPayoutsLoad();
    setPayoutError(null);
    try {
      const batches = await api.listPayouts('owner', { limit: PAYOUTS_PAGE_SIZE, offset });
      if (stale()) return;
      setPayouts(batches.payouts);
      setPayoutTotal(batches.total);
    } catch (error) {
      if (stale()) return;
      setPayoutError(
        error instanceof ApiError ? error.message : 'Impossible de charger vos reversements.',
      );
    }
  }, [beginPayoutsLoad]);

  const userId = user?.id;
  useEffect(() => {
    if (!userId || userRole !== 'owner') return;
    void loadPayouts(payoutPage * PAYOUTS_PAGE_SIZE);
  }, [userId, userRole, payoutPage, loadPayouts]);

  useEffect(() => {
    if (!userId || userRole !== 'owner') return;
    load(
      {
        status: status === 'all' ? undefined : status,
        concierge_id: conciergeId || undefined,
        from: from || undefined,
        to: to ? `${to}T23:59:59.999Z` : undefined,
      },
      page * PAGE_SIZE,
    );
  }, [userId, userRole, status, conciergeId, from, to, page, load]);

  if (authLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }
  if (!user || userRole !== 'owner') return <Navigate to="/" replace />;

  const onFilterChange = (apply: () => void) => {
    setPage(0);
    apply();
  };

  const exportCsv = async () => {
    setExporting(true);
    try {
      // La route et le client typé existaient ; aucun écran n'appelait l'export.
      saveBlob(await api.exportCommissionsCsv('owner', filters), 'mes-revenus.csv');
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Erreur',
        description: error instanceof ApiError ? error.message : 'Export CSV impossible',
      });
    } finally {
      setExporting(false);
    }
  };

  const openBordereau = async (payout: PayoutDTO) => {
    setBordereauId(payout.id);
    try {
      saveBlob(await api.downloadPayoutBordereau(payout.id), `bordereau-${payout.reference}.pdf`);
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Erreur',
        description: error instanceof ApiError ? error.message : 'Bordereau indisponible',
      });
    } finally {
      setBordereauId(null);
    }
  };

  const totals = data?.totals ?? { earned: 0, pending: 0, paid: 0, refunded: 0 };
  const counts = data?.counts ?? { all: 0, pending: 0, paid: 0, refunded: 0 };
  const total = data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const hasFilter = status !== 'all' || !!conciergeId || !!from || !!to;

  const resetFilters = () => {
    setPage(0);
    setStatus('all');
    setFrom('');
    setTo('');
    setSearchParams({}, { replace: true });
  };

  const tiles = [
    {
      key: 'pending',
      label: 'En attente de versement',
      amount: totals.pending,
      count: counts.pending,
      icon: Clock,
      // Lot AI (F5) : versé au prochain lot seulement après la fin de la prestation.
      note:
        (totals.upcoming ?? 0) > 0
          ? `Dont ${formatMoney(totals.upcoming ?? 0)} versé${(counts.upcoming ?? 0) > 1 ? 's' : ''} après la fin de la prestation`
          : undefined,
    },
    { key: 'paid', label: 'Versé', amount: totals.paid, count: counts.paid, icon: CheckCircle },
    {
      key: 'refunded',
      label: 'Remboursé',
      amount: totals.refunded,
      count: counts.refunded,
      icon: Undo2,
    },
  ];

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="owner" />
      <main id="contenu" className="container mx-auto px-4 py-8">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-4xl font-bold mb-1">Revenus</h1>
            <p className="text-muted-foreground">
              Ce que vous rapportent vos réservations, et ce qui vous a été versé
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {loading && <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />}
            <Button
              variant="outline"
              onClick={exportCsv}
              disabled={exporting}
              className="flex items-center gap-2"
            >
              {exporting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Download className="w-4 h-4" />
              )}
              Exporter CSV
            </Button>
          </div>
        </div>

        <div className="mb-6">
          <PayoutAccountCard />
        </div>

        <Card className="mb-4">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Revenus nets</CardTitle>
            <Wallet className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">{formatMoney(totals.earned)}</div>
            {/* Le total incluait les commissions remboursées : la page annonçait
                un revenu que /owner/stats contredisait, sans que rien ne l'explique. */}
            <p className="text-xs text-muted-foreground mt-1">
              Hors réservations remboursées
              {totals.refunded > 0 && ` (${formatMoney(totals.refunded)} repris)`}. En attente +
              versé{(totals.on_hold ?? 0) > 0 && ' + gelé'}.
            </p>
            {/* Lot AI (F6) : une commission gelée par une contestation bancaire était comptée sans
                le dire ; elle n'est versée que si la contestation est gagnée. */}
            {(totals.on_hold ?? 0) > 0 && (
              <p className="text-xs text-muted-foreground mt-1">
                Dont {formatMoney(totals.on_hold ?? 0)} gelé{(counts.on_hold ?? 0) > 1 ? 's' : ''} : le
                cycliste conteste le paiement auprès de sa banque. Versé si la contestation est
                rejetée, repris si elle aboutit.
              </p>
            )}
          </CardContent>
        </Card>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
          {tiles.map((tile) => {
            const active = status === tile.key;
            const Icon = tile.icon;
            return (
              <Card
                key={tile.key}
                role="button"
                tabIndex={0}
                aria-pressed={active}
                onClick={() => onFilterChange(() => setStatus(active ? 'all' : tile.key))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onFilterChange(() => setStatus(active ? 'all' : tile.key));
                  }
                }}
                className={`cursor-pointer transition-colors hover:bg-accent/50 ${
                  active ? 'ring-2 ring-primary' : ''
                }`}
              >
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium">{tile.label}</CardTitle>
                  <Icon className="h-4 w-4 text-muted-foreground" />
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">{formatMoney(tile.amount)}</div>
                  <p className="text-xs text-muted-foreground mt-1">
                    {tile.count} réservation{tile.count > 1 ? 's' : ''}
                  </p>
                  {tile.note && <p className="text-xs text-muted-foreground mt-1">{tile.note}</p>}
                </CardContent>
              </Card>
            );
          })}
        </div>
        <p className="text-sm text-muted-foreground mb-6">
          Une réservation vous est versée une fois la prestation rendue (fin du créneau, sortie ou
          annulation) ; une période de pass, dès son paiement.
        </p>

        <Card className="mb-6">
          <CardContent className="flex flex-wrap items-end gap-4 p-4">
            <div className="space-y-1">
              <Label htmlFor="revenue-from">Du</Label>
              <Input
                id="revenue-from"
                type="date"
                className="w-40"
                value={from}
                onChange={(e) => onFilterChange(() => setFrom(e.target.value))}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="revenue-to">Au</Label>
              <Input
                id="revenue-to"
                type="date"
                className="w-40"
                value={to}
                onChange={(e) => onFilterChange(() => setTo(e.target.value))}
              />
            </div>
            {conciergeId && (
              <Badge variant="secondary" className="flex items-center gap-2 h-10 px-3">
                {conciergeName || 'Conciergerie sélectionnée'}
                <button
                  type="button"
                  aria-label="Retirer le filtre de conciergerie"
                  onClick={() => {
                    setPage(0);
                    setSearchParams({}, { replace: true });
                  }}
                >
                  <X className="w-3 h-3" />
                </button>
              </Badge>
            )}
            {hasFilter && (
              <Button variant="ghost" onClick={resetFilters} className="flex items-center gap-2">
                <X className="w-4 h-4" />
                Réinitialiser
              </Button>
            )}
            <p className="text-xs text-muted-foreground ml-auto max-w-xs text-right">
              Les totaux suivent la période choisie. L'export CSV reprend les filtres affichés.
            </p>
          </CardContent>
        </Card>

        <HostPenaltiesCard scope="owner" />

        {(payouts.length > 0 || payoutError) && (
          <Card className="mb-6">
            <CardHeader>
              <CardTitle>Mes reversements</CardTitle>
              <CardDescription>
                Les virements groupés effectués sur votre compte bancaire
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {payoutError && (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p role="alert" className="text-sm text-destructive">{payoutError}</p>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void loadPayouts(payoutPage * PAYOUTS_PAGE_SIZE)}
                  >
                    Réessayer
                  </Button>
                </div>
              )}
              {payouts.map((payout) => {
                const meta = PAYOUT_STATUS[payout.status] ?? {
                  label: payout.status,
                  variant: 'outline' as const,
                };
                return (
                  <div
                    key={payout.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4"
                  >
                    <div>
                      <p className="font-mono text-sm font-semibold">{payout.reference}</p>
                      <p className="text-xs text-muted-foreground">
                        {payout.commission_count} réservation
                        {payout.commission_count > 1 ? 's' : ''}
                        {payout.processed_at
                          ? ` — versé le ${format(new Date(payout.processed_at), 'dd/MM/yyyy', { locale: fr })}`
                          : ` — créé le ${format(new Date(payout.created_at), 'dd/MM/yyyy', { locale: fr })}`}
                      </p>
                      {/* Un virement en échec n'était visible nulle part côté
                          propriétaire : il attendait un versement qui ne venait pas. */}
                      {!!payout.penalty_amount && (
                        <p className="text-xs text-muted-foreground">
                          Après {formatMoney(payout.penalty_amount)} de pénalités d'annulation compensées
                        </p>
                      )}
                      {payout.failure_reason && (
                        <p className="mt-2 flex items-start gap-2 text-sm text-destructive">
                          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                          {payout.failure_reason}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-semibold tabular-nums">{formatMoney(payout.amount)}</span>
                      <Badge variant={meta.variant}>{meta.label}</Badge>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => openBordereau(payout)}
                        disabled={bordereauId === payout.id}
                        className="flex items-center gap-2"
                      >
                        {bordereauId === payout.id ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <FileText className="w-4 h-4" />
                        )}
                        Bordereau
                      </Button>
                    </div>
                  </div>
                );
              })}
              <ListPager
                page={payoutPage}
                pageSize={PAYOUTS_PAGE_SIZE}
                total={payoutTotal}
                onPageChange={setPayoutPage}
              />
            </CardContent>
          </Card>
        )}

        {loadError ? (
          <div className="text-center py-20 space-y-4">
            <p className="text-muted-foreground">{loadError}</p>
            <Button variant="outline" onClick={() => load(filters, page * PAGE_SIZE)}>
              Réessayer
            </Button>
          </div>
        ) : !data ? (
          <div className="flex justify-center py-20">
            <Loader2 className="w-8 h-8 animate-spin" />
          </div>
        ) : (
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <CardTitle>Détail par réservation</CardTitle>
                  <CardDescription>
                    {total === 0
                      ? 'Aucune ligne'
                      : `${total} ligne${total > 1 ? 's' : ''} — page ${page + 1} sur ${pageCount}`}
                  </CardDescription>
                </div>
                {pageCount > 1 && (
                  <div className="flex items-center gap-2">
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
            </CardHeader>
            <CardContent>
              {data.commissions.length === 0 ? (
                <p className="text-muted-foreground text-center py-8">
                  {hasFilter
                    ? 'Aucune ligne ne correspond à ces filtres.'
                    : 'Aucun revenu enregistré pour le moment.'}
                </p>
              ) : (
                <div className="space-y-4">
                  {data.commissions.map((commission) => {
                    const meta = commissionStatus(commission.status);
                    const refunded = commission.status === 'refunded';
                    const reservation = commission.reservations;
                    return (
                      <div key={commission.id} className="border rounded-lg p-4">
                        <div className="flex flex-wrap justify-between items-start gap-3 mb-3">
                          <div>
                            {/* La conciergerie et les dates étaient déjà dans la
                                réponse : la ligne n'affichait qu'un identifiant. */}
                            <p className="font-semibold">
                              {reservation?.concierge_services?.name ?? 'Conciergerie supprimée'}
                            </p>
                            <p className="text-sm text-muted-foreground">
                              {reservation
                                ? `${format(new Date(reservation.start_date), 'dd/MM/yyyy HH:mm', { locale: fr })} → ${format(new Date(reservation.end_date), 'dd/MM/yyyy HH:mm', { locale: fr })}`
                                : format(new Date(commission.created_at), 'dd MMMM yyyy', {
                                    locale: fr,
                                  })}
                            </p>
                            <p className="text-xs text-muted-foreground font-mono mt-1">
                              {commission.kind === 'overstay' ? 'Dépassement — réservation' : 'Réservation'} #{commission.reservation_id.slice(0, 8)}
                            </p>
                          </div>
                          <Badge variant={meta.variant}>{meta.label}</Badge>
                        </div>

                        <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-sm">
                          <div>
                            <p className="text-muted-foreground">Payé par le cycliste</p>
                            <p className="font-semibold">
                              {reservation ? formatMoney(paidByCyclist(commission, reservation).net) : '—'}
                            </p>
                            {/* Lot AF (F3) : remboursée en partie ⇒ le net, à côté d'un net hôte déjà réduit. */}
                            {reservation && paidByCyclist(commission, reservation).partial && (
                              <p className="text-xs text-muted-foreground">
                                réglé {formatMoney(paidByCyclist(commission, reservation).initial)}
                              </p>
                            )}
                          </div>
                          <div>
                            <p className="text-muted-foreground">Commission plateforme</p>
                            <p className="font-semibold">
                              {formatMoney(commission.platform_amount)}
                              <span className="text-muted-foreground font-normal">
                                {' '}
                                ({(commission.commission_rate * 100).toFixed(1)} %
                                {commission.fixed_fee > 0 &&
                                  ` + ${formatMoney(commission.fixed_fee)}`}
                                )
                              </span>
                            </p>
                          </div>
                          <div>
                            <p className="text-muted-foreground">
                              {refunded ? 'Montant repris' : 'Votre part'}
                            </p>
                            <p
                              className={`font-semibold text-lg ${refunded ? 'text-destructive' : ''}`}
                            >
                              {formatMoney(commission.owner_payout_amount)}
                            </p>
                          </div>
                        </div>

                        {/* `paid_at` reste renseigné après un remboursement : la page
                            affichait « Payé le … » sur de l'argent repris. */}
                        {commission.paid_at && !refunded && (
                          <p className="text-xs text-muted-foreground mt-3">
                            Versé le{' '}
                            {format(new Date(commission.paid_at), 'dd MMMM yyyy à HH:mm', {
                              locale: fr,
                            })}
                            {commission.payout_reference && (
                              <> — lot {commission.payout_reference}</>
                            )}
                          </p>
                        )}
                        {refunded && (
                          <p className="text-xs text-muted-foreground mt-3">
                            Réservation remboursée au cycliste : cette somme ne vous est pas due.
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </main>
    </div>
  );
}
