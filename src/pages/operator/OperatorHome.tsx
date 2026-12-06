import { useCallback, useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api, ApiError } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import type { MyOrganizationDTO, OperatorOverviewDTO, OperatorSitesPageDTO } from '@/lib/apiTypes';
import { useStaleGuard } from '@/hooks/useStaleGuard';

const PAGE = 20;
// ponytail: l'occupation est rafraîchie par interrogation toutes les 30 s ; brancher le flux
// SSE si une mise à jour à la seconde devient nécessaire.
const REFRESH_MS = 30_000;

/** Console opérateur (lot C1) : vue consolidée des sites d'une organisation `operator`. */
export default function OperatorHome() {
  const { user, loading: authLoading } = useAuth();
  const [orgs, setOrgs] = useState<MyOrganizationDTO[] | null>(null);
  const [orgId, setOrgId] = useState<string | null>(null);
  const [overview, setOverview] = useState<OperatorOverviewDTO | null>(null);
  const [page, setPage] = useState<OperatorSitesPageDTO | null>(null);
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const userId = user?.id;

  const loadOrgs = useCallback(async () => {
    setError(null);
    try {
      const mine = (await api.listMyOrganizations()).filter((o) => o.type === 'operator' && o.status !== 'suspended');
      setOrgs(mine);
      setOrgId((current) => current ?? mine[0]?.id ?? null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Impossible de charger vos organisations.');
    }
  }, []);

  const beginLoad = useStaleGuard();
  const loadConsole = useCallback(async () => {
    if (!orgId) return;
    const stale = beginLoad();
    try {
      const [o, p] = await Promise.all([
        api.getOperatorOverview(orgId),
        api.listOperatorSites(orgId, { limit: PAGE, offset }),
      ]);
      // Une réponse de l'organisation quittée n'affiche pas ses chiffres sous le nom de la nouvelle.
      if (stale()) return;
      setOverview(o);
      setPage(p);
      setError(null);
    } catch (e) {
      if (stale()) return;
      setError(e instanceof ApiError ? e.message : 'Impossible de charger la console.');
    }
  }, [orgId, offset, beginLoad]);

  useEffect(() => {
    if (userId) loadOrgs();
  }, [userId, loadOrgs]);

  useEffect(() => {
    loadConsole();
    const timer = window.setInterval(loadConsole, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [loadConsole]);

  if (authLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }
  if (!user) return <Navigate to="/auth" replace />;

  const retry = () => (orgs === null ? loadOrgs() : loadConsole());

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="owner" />
      <main id="contenu" className="container mx-auto px-4 py-8 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold">Console opérateur</h1>
            <p className="text-sm text-muted-foreground">Vos sites en un coup d’œil.</p>
          </div>
          {orgs && orgs.length > 1 && orgId && (
            <Select
              value={orgId}
              onValueChange={(v) => {
                // Les chiffres de l'organisation quittée ne restent pas affichés sous le nom de la nouvelle.
                setOverview(null);
                setPage(null);
                setOrgId(v);
                setOffset(0);
              }}
            >
              <SelectTrigger className="w-56" aria-label="Organisation">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {orgs.map((o) => (
                  <SelectItem key={o.id} value={o.id}>
                    {o.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>

        {error ? (
          <div className="space-y-3">
            <p role="alert" className="text-destructive">
              {error}
            </p>
            <Button variant="outline" onClick={retry}>
              Réessayer
            </Button>
          </div>
        ) : orgs === null || (orgId && !overview) ? (
          <Loader2 className="w-6 h-6 animate-spin" aria-label="Chargement de la console" />
        ) : orgs.length === 0 ? (
          <p className="text-muted-foreground">
            Vous ne faites partie d’aucune organisation opérateur. Elle est créée par son responsable, puis validée par
            notre équipe.
          </p>
        ) : (
          overview && (
            <>
              {overview.organization.status === 'pending' && (
                <p className="rounded-md border p-3 text-sm">Organisation en attente de validation par notre équipe.</p>
              )}
              <section aria-label="Indicateurs" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <Kpi label="Occupation actuelle" value={`${overview.occupied} / ${overview.capacity}`} />
                <Kpi label="Pass actifs" value={String(overview.active_passes)} />
                <Kpi label={`Revenu net (${overview.revenue_days} j)`} value={formatMoney(overview.revenue_net)} />
                <Kpi label="À verser" value={formatMoney(overview.payout_due)} />
                <Kpi label="Litiges ouverts" value={String(overview.open_disputes)} />
              </section>

              <section aria-label="Sites" className="space-y-3">
                <h2 className="text-lg font-semibold">Sites ({overview.site_count})</h2>
                {page && page.sites.length === 0 ? (
                  <p className="text-muted-foreground">
                    Aucun site rattaché : rattachez vos conciergeries à l’organisation pour les voir ici.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {page?.sites.map((s) => (
                      <li key={s.id}>
                        <Card>
                          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
                            <div className="min-w-0">
                              <p className="font-medium">{s.name}</p>
                              <p className="text-muted-foreground">
                                {s.address}, {s.city}
                              </p>
                            </div>
                            <p>
                              {s.occupied} / {s.capacity} occupées · {s.active_passes} pass · {formatMoney(s.revenue_net)}
                            </p>
                            <Button asChild variant="outline" size="sm">
                              <Link to={`/operator/${overview.organization.id}/sites/${s.id}`}>Détail</Link>
                            </Button>
                          </CardContent>
                        </Card>
                      </li>
                    ))}
                  </ul>
                )}
                {page && page.total > PAGE && (
                  <nav aria-label="Pagination des sites" className="flex items-center gap-3">
                    <Button variant="outline" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>
                      Précédent
                    </Button>
                    <span className="text-sm">
                      {offset + 1}–{Math.min(offset + PAGE, page.total)} sur {page.total}
                    </span>
                    <Button
                      variant="outline"
                      disabled={offset + PAGE >= page.total}
                      onClick={() => setOffset(offset + PAGE)}
                    >
                      Suivant
                    </Button>
                  </nav>
                )}
              </section>
            </>
          )
        )}
      </main>
    </div>
  );
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <Card>
      <CardHeader className="pb-1">
        <CardTitle className="text-sm font-medium text-muted-foreground">{label}</CardTitle>
      </CardHeader>
      <CardContent className="text-2xl font-bold">{value}</CardContent>
    </Card>
  );
}
