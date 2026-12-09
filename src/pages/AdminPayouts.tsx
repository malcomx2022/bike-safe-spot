import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { Navigate } from 'react-router-dom';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Loader2, TrendingUp, Clock, CheckCircle, Banknote, Info } from 'lucide-react';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import { api, ApiError } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { commissionStatus } from '@/lib/commissionStatus';
import type { AdminCommissionsDTO, CommissionDTO } from '@/lib/apiTypes';
import ListPager from '@/components/ListPager';
import PayoutBatches from '@/components/PayoutBatches';
import HostPenaltiesCard from '@/components/HostPenaltiesCard';
import UnknownTransfersCard from '@/components/UnknownTransfersCard';

/** Commissions par page dans chaque onglet (lot C : paginées côté serveur). */
export const PAYOUT_COMMISSIONS_PAGE_SIZE = 20;

export default function AdminPayouts() {
  const { user, userRole, loading: authLoading } = useAuth();
  const [pendingData, setPendingData] = useState<AdminCommissionsDTO | null>(null);
  const [paidData, setPaidData] = useState<AdminCommissionsDTO | null>(null);
  const [pendingPage, setPendingPage] = useState(0);
  const [paidPage, setPaidPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const loadSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoadError(null);
    try {
      // Le scope admin renvoie déjà le profil du propriétaire, la conciergerie et
      // la référence du lot. Lot C : chaque onglet charge sa page ; les totaux et
      // effectifs viennent du serveur, calculés sur toutes les commissions.
      const size = PAYOUT_COMMISSIONS_PAGE_SIZE;
      const [due, done] = await Promise.all([
        api.adminCommissions({ status: 'pending', limit: size, offset: pendingPage * size }),
        api.adminCommissions({ status: 'paid', limit: size, offset: paidPage * size }),
      ]);
      if (seq !== loadSeq.current) return;
      setPendingData(due);
      setPaidData(done);
    } catch (error) {
      if (seq !== loadSeq.current) return;
      // Sans ce message, un échec réseau affichait 0,00 € sur un écran financier.
      setLoadError(
        error instanceof ApiError ? error.message : 'Impossible de charger les commissions.',
      );
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [pendingPage, paidPage]);

  const userId = user?.id;
  useEffect(() => {
    if (userId && userRole === 'admin') load();
  }, [userId, userRole, load]);

  const pending = pendingData?.commissions ?? [];
  const paid = paidData?.commissions ?? [];
  const counts = pendingData?.counts;
  const totals = pendingData?.totals;
  const pendingCount = counts?.pending ?? 0;
  const paidCount = counts?.paid ?? 0;
  // Ni dues ni payées : ces lignes n'apparaissent dans aucun onglet. L'écart doit se lire.
  const refundedCount = counts?.refunded ?? 0;
  const totalPending = totals?.pending ?? 0;
  // Lot AI (F5) : seules les commissions dont la prestation est rendue entrent dans le prochain
  // lot ; les autres attendent la fin de leur créneau (lot AC).
  const totalPayable = totals?.payable ?? totalPending;
  const totalUpcoming = totals?.upcoming ?? 0;
  const upcomingCount = counts?.upcoming ?? 0;
  const payableCount = counts?.payable ?? pendingCount;
  const totalOnHold = totals?.on_hold ?? 0;
  const onHoldCount = counts?.on_hold ?? 0;
  const totalPaid = totals?.paid ?? 0;
  // Même définition que /admin/stats et /admin/reports.
  const platformRevenue = totals?.platform_revenue ?? 0;

  if (authLoading || loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }

  if (!user || userRole !== 'admin') {
    return <Navigate to="/" replace />;
  }

  const CommissionRow = ({ c }: { c: CommissionDTO }) => {
    const s = commissionStatus(c.status);
    return (
      <div className="border rounded-lg p-4">
        <div className="flex flex-wrap justify-between items-start gap-3 mb-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 mb-1">
              <p className="font-semibold">{c.owner_profile?.full_name || 'Propriétaire'}</p>
              <Badge variant={s.variant}>{s.label}</Badge>
            </div>
            <p className="text-sm text-muted-foreground break-all">{c.owner_profile?.email}</p>
            <p className="text-xs text-muted-foreground mt-1">
              {c.reservations?.concierge_services?.name ?? 'Conciergerie'}
              {c.kind === 'overstay' ? ' · dépassement' : ''}
            </p>
          </div>
          <div className="text-right">
            <p className="text-2xl font-bold text-primary">{formatMoney(c.owner_payout_amount)}</p>
            <p className="text-xs text-muted-foreground">
              Commission : {formatMoney(c.platform_amount)}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap justify-between items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span>Réservation #{c.reservation_id.slice(0, 8)}</span>
          {/* Sans cette mention, rien ne disait qu'une commission était déjà
              regroupée dans un lot en cours de versement. */}
          {c.payout_reference ? (
            <span className="font-mono">Lot {c.payout_reference}</span>
          ) : (
            c.status === 'pending' && <span>Pas encore regroupée</span>
          )}
          <span>{format(new Date(c.created_at), 'd MMM yyyy', { locale: fr })}</span>
        </div>

        {c.paid_at && (
          <p className="text-xs text-muted-foreground mt-2">
            Payée le {format(new Date(c.paid_at), "d MMMM yyyy 'à' HH:mm", { locale: fr })}
          </p>
        )}
      </div>
    );
  };

  const CommissionList = ({
    rows,
    empty,
    page,
    total,
    onPageChange,
  }: {
    rows: CommissionDTO[];
    empty: string;
    page: number;
    total: number;
    onPageChange: (page: number) => void;
  }) => {
    if (loadError) {
      return (
        <div className="text-center py-8 space-y-3">
          <p className="text-muted-foreground">{loadError}</p>
          <Button variant="outline" onClick={load}>
            Réessayer
          </Button>
        </div>
      );
    }
    if (rows.length === 0) {
      return <p className="text-center py-8 text-muted-foreground">{empty}</p>;
    }
    return (
      <div className="space-y-3">
        {rows.map((c) => (
          <CommissionRow key={c.id} c={c} />
        ))}
        <ListPager
          page={page}
          pageSize={PAYOUT_COMMISSIONS_PAGE_SIZE}
          total={total}
          onPageChange={onPageChange}
        />
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="admin" />
      <main id="contenu" className="container mx-auto px-4 py-8">
        <div className="mb-8">
          <h1 className="text-4xl font-bold mb-2">Reversements</h1>
          <p className="text-muted-foreground">
            Regroupez les commissions dues, puis versez-les aux propriétaires.
          </p>
        </div>

        {loadError && (
          <Card className="mb-6 border-destructive/40">
            <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4">
              <p className="text-sm text-muted-foreground">
                {loadError} Les montants ci-dessous sont incomplets.
              </p>
              <Button variant="outline" size="sm" onClick={load}>
                Réessayer
              </Button>
            </CardContent>
          </Card>
        )}

        <UnknownTransfersCard />

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">À reverser</CardTitle>
              <Clock className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-bike-orange">{formatMoney(totalPayable)}</div>
              <p className="text-xs text-muted-foreground mt-1">
                {payableCount} commission{payableCount > 1 ? 's' : ''} versable{payableCount > 1 ? 's' : ''} au
                prochain lot
              </p>
              {upcomingCount > 0 && (
                <p className="text-xs text-muted-foreground mt-1">
                  + {formatMoney(totalUpcoming)} après la fin de la prestation ({upcomingCount} commission
                  {upcomingCount > 1 ? 's' : ''})
                </p>
              )}
              {onHoldCount > 0 && (
                <p className="text-xs text-muted-foreground mt-1">
                  {formatMoney(totalOnHold)} gelé{onHoldCount > 1 ? 's' : ''} par une contestation bancaire (
                  {onHoldCount})
                </p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Total reversé</CardTitle>
              <CheckCircle className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-bike-green">{formatMoney(totalPaid)}</div>
              <p className="text-xs text-muted-foreground mt-1">
                {paidCount} commission{paidCount > 1 ? 's' : ''} payée
                {paidCount > 1 ? 's' : ''}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Revenus plateforme</CardTitle>
              <TrendingUp className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-primary">{formatMoney(platformRevenue)}</div>
              <p className="text-xs text-muted-foreground mt-1">
                {refundedCount > 0
                  ? `${refundedCount} commission${refundedCount > 1 ? 's' : ''} remboursée${refundedCount > 1 ? 's' : ''} exclue${refundedCount > 1 ? 's' : ''}`
                  : 'Remboursements exclus'}
              </p>
            </CardContent>
          </Card>
        </div>

        <Tabs defaultValue="batches" className="space-y-4">
          <TabsList>
            <TabsTrigger value="batches" className="flex items-center gap-2">
              <Banknote className="w-4 h-4" />
              Lots de reversement
            </TabsTrigger>
            <TabsTrigger value="pending" className="flex items-center gap-2">
              <Clock className="w-4 h-4" />
              Commissions dues ({pendingCount})
            </TabsTrigger>
            <TabsTrigger value="paid" className="flex items-center gap-2">
              <CheckCircle className="w-4 h-4" />
              Commissions payées ({paidCount})
            </TabsTrigger>
          </TabsList>

          <TabsContent value="batches" className="space-y-4">
            <PayoutBatches onBatchesChanged={load} />
          </TabsContent>

          <TabsContent value="pending" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>Commissions dues</CardTitle>
                <CardDescription>
                  Le détail, commission par commission, de ce qui reste à verser. Une commission
                  n'entre dans un lot qu'une fois la prestation rendue (fin du créneau, réservation
                  terminée ou annulée) ; une période de pass ou un dépassement, dès son paiement.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {/* Le versement passait auparavant aussi par des boutons de cette
                    liste, qui basculaient le statut sans émettre le moindre
                    virement — et faisaient échouer le lot correspondant. */}
                <p className="flex items-start gap-2 rounded-md border bg-muted/40 p-3 text-sm text-muted-foreground">
                  <Info className="w-4 h-4 mt-0.5 shrink-0" />
                  Cette vue est en consultation. Le versement se fait depuis l'onglet « Lots de
                  reversement », seul circuit qui déclenche le virement, écrit au grand-livre et
                  produit un bordereau.
                </p>
                <CommissionList
                  rows={pending}
                  empty="Aucune commission due : tout a été reversé."
                  page={pendingPage}
                  total={pendingData?.total ?? 0}
                  onPageChange={setPendingPage}
                />
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="paid" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>Commissions payées</CardTitle>
                <CardDescription>Historique des commissions déjà reversées.</CardDescription>
              </CardHeader>
              <CardContent>
                <CommissionList
                  rows={paid}
                  empty="Aucune commission reversée pour le moment."
                  page={paidPage}
                  total={paidData?.total ?? 0}
                  onPageChange={setPaidPage}
                />
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>

        <div className="mt-6">
          <HostPenaltiesCard scope="admin" />
        </div>
      </main>
    </div>
  );
}
