import { useCallback, useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api, ApiError } from '@/lib/api';
import type { AdminOrganizationDTO, OrganizationStatus, OrganizationType } from '@/lib/apiTypes';
import { useStaleGuard } from '@/hooks/useStaleGuard';

const STATUS_LABELS: Record<OrganizationStatus, string> = {
  pending: 'En attente',
  active: 'Active',
  suspended: 'Suspendue',
};
const STATUSES = Object.keys(STATUS_LABELS) as OrganizationStatus[];
const TYPE_LABELS: Record<OrganizationType, string> = { operator: 'Opérateur', employer: 'Employeur' };

/** Validation admin des organisations B2B (lot B2) : une organisation naît `pending`. */
export default function AdminOrganizations() {
  const { user, userRole, loading: authLoading } = useAuth();
  const { toast } = useToast();
  const [filter, setFilter] = useState<OrganizationStatus | 'all'>('pending');
  const [orgs, setOrgs] = useState<AdminOrganizationDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const isAdmin = !!user && userRole === 'admin';
  const status = filter === 'all' ? undefined : filter;

  const beginLoad = useStaleGuard();
  const load = useCallback(async () => {
    const stale = beginLoad();
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api.listOrganizations(status);
      if (stale()) return;
      setOrgs(res);
    } catch (error) {
      if (stale()) return;
      setLoadError(error instanceof ApiError ? error.message : 'Impossible de charger les organisations.');
    } finally {
      if (!stale()) setLoading(false);
    }
  }, [status, beginLoad]);

  useEffect(() => {
    if (isAdmin) load();
  }, [isAdmin, load]);

  const changeStatus = async (org: AdminOrganizationDTO, next: 'active' | 'suspended') => {
    try {
      const updated = await api.setOrganizationStatus(org.id, next);
      // Sortie du filtre courant, l'organisation quitte la liste affichée.
      setOrgs((list) =>
        list.flatMap((o) =>
          o.id !== updated.id ? [o] : status && updated.status !== status ? [] : [{ ...o, ...updated }],
        ),
      );
      toast({ title: `${org.name} : ${STATUS_LABELS[updated.status]}` });
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Statut non modifié',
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
  if (!isAdmin) return <Navigate to="/" replace />;

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="admin" />
      <main id="contenu" className="container mx-auto px-4 py-8 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold">Organisations</h1>
            <p className="text-sm text-muted-foreground">
              Opérateurs et employeurs : une organisation créée attend votre validation.
            </p>
          </div>
          <Select value={filter} onValueChange={(v) => setFilter(v as OrganizationStatus | 'all')}>
            <SelectTrigger className="w-44" aria-label="Filtrer par statut">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Tous les statuts</SelectItem>
              {STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {STATUS_LABELS[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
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
          <Loader2 className="w-6 h-6 animate-spin" aria-label="Chargement des organisations" />
        ) : orgs.length === 0 ? (
          <p className="text-muted-foreground">
            {filter === 'pending' ? 'Aucune organisation en attente de validation.' : 'Aucune organisation.'}
          </p>
        ) : (
          <ul className="space-y-3">
            {orgs.map((org) => (
              <li key={org.id}>
                <Card>
                  <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
                    <div className="min-w-0">
                      <CardTitle className="text-lg">{org.name}</CardTitle>
                      <p className="text-xs text-muted-foreground">
                        {TYPE_LABELS[org.type]} · {STATUS_LABELS[org.status]} · créée le{' '}
                        {format(new Date(org.created_at), 'dd/MM/yyyy', { locale: fr })}
                        {org.siret ? ` · SIRET ${org.siret}` : ''}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      {org.status !== 'active' && (
                        <Button size="sm" onClick={() => changeStatus(org, 'active')}>
                          Valider
                        </Button>
                      )}
                      {org.status !== 'suspended' && (
                        <Button size="sm" variant="outline" onClick={() => changeStatus(org, 'suspended')}>
                          Suspendre
                        </Button>
                      )}
                    </div>
                  </CardHeader>
                  <CardContent className="text-sm text-muted-foreground">
                    {org.member_count} membre{org.member_count > 1 ? 's' : ''} · {org.site_count} site
                    {org.site_count > 1 ? 's' : ''}
                    {org.billing_email ? ` · facturation ${org.billing_email}` : ''}
                  </CardContent>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}
