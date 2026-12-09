import { useCallback, useEffect, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { api, ApiError } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import type { OperatorSiteDetailDTO } from '@/lib/apiTypes';

const ROLE_LABELS: Record<string, string> = { owner: 'Owner', manager: 'Manager', staff: 'Équipe', billing: 'Facturation' };

/** Fiche d'un site dans la console opérateur (lot C1). */
export default function OperatorSite() {
  const { orgId = '', siteId = '' } = useParams();
  const { user, loading: authLoading } = useAuth();
  const [site, setSite] = useState<OperatorSiteDetailDTO | null>(null);
  const [error, setError] = useState<string | null>(null);
  const userId = user?.id;

  const load = useCallback(async () => {
    setError(null);
    try {
      setSite(await api.getOperatorSite(orgId, siteId));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Impossible de charger le site.');
    }
  }, [orgId, siteId]);

  useEffect(() => {
    if (userId) load();
  }, [userId, load]);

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
      <Navigation userType="owner" />
      <main id="contenu" className="container mx-auto px-4 py-8 space-y-6">
        <Link to="/operator" className="text-sm underline">
          ← Console opérateur
        </Link>
        {/* Lot AF (F7) : la page garde un titre de niveau 1 pendant le chargement et en erreur. */}
        {!site && <h1 className="text-2xl font-bold">Site de l’opérateur</h1>}
        {error ? (
          <div className="space-y-3">
            <p role="alert" className="text-destructive">
              {error}
            </p>
            <Button variant="outline" onClick={load}>
              Réessayer
            </Button>
          </div>
        ) : !site ? (
          <Loader2 className="w-6 h-6 animate-spin" aria-label="Chargement du site" />
        ) : (
          <>
            <div>
              <h1 className="text-2xl font-bold">{site.name}</h1>
              <p className="text-sm text-muted-foreground">
                {site.address}, {site.postal_code} {site.city}
                {site.is_active ? '' : ' · désactivé'}
              </p>
              <Button asChild size="sm" variant="outline" className="mt-2">
                <Link to={`/controle?site=${site.id}`}>Contrôler les entrées</Link>
              </Button>
            </div>
            <section aria-label="Activité" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-sm">
              <Stat label="Occupation actuelle" value={`${site.occupied} / ${site.capacity}`} />
              <Stat label="Pass actifs" value={String(site.active_passes)} />
              <Stat label="Réservations à venir" value={String(site.upcoming_reservations)} />
              <Stat label={`Revenu net (${site.revenue_days} j)`} value={formatMoney(site.revenue_net)} />
            </section>
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Tarifs et conditions</CardTitle>
              </CardHeader>
              <CardContent className="space-y-1 text-sm">
                <p>
                  {formatMoney(site.rates.hourly)}/h · {formatMoney(site.rates.daily)}/jour
                  {site.rates.weekly !== null && ` · ${formatMoney(site.rates.weekly)}/semaine`}
                  {site.rates.monthly !== null && ` · ${formatMoney(site.rates.monthly)}/mois`}
                </p>
                <p className="text-muted-foreground">
                  Annulation gratuite jusqu’à {site.cancellation.cutoff_hours} h avant le début
                  {site.cancellation.fee_rate > 0 && `, puis ${Math.round(site.cancellation.fee_rate * 100)} % retenus`}.
                </p>
                {site.open_disputes > 0 && <p className="text-destructive">{site.open_disputes} litige(s) ouvert(s).</p>}
              </CardContent>
            </Card>
            {site.team && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">Équipe</CardTitle>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-1 text-sm">
                    {site.team.map((m) => (
                      <li key={m.user_id}>
                        {m.full_name ?? m.email} · {ROLE_LABELS[m.role] ?? m.role}
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            )}
          </>
        )}
      </main>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Card>
      <CardHeader className="pb-1">
        <CardTitle className="text-sm font-medium text-muted-foreground">{label}</CardTitle>
      </CardHeader>
      <CardContent className="text-xl font-bold">{value}</CardContent>
    </Card>
  );
}
