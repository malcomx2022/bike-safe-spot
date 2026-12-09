import { useCallback, useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { Download, Loader2 } from 'lucide-react';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api, ApiError, saveBlob } from '@/lib/api';
import type { EmployerLeadDTO, EmployerLeadStatus } from '@/lib/apiTypes';
import { useStaleGuard } from '@/hooks/useStaleGuard';

const STATUS_LABELS: Record<EmployerLeadStatus, string> = {
  new: 'Nouveau',
  contacted: 'Contacté',
  qualified: 'Qualifié',
  lost: 'Perdu',
};
const STATUSES = Object.keys(STATUS_LABELS) as EmployerLeadStatus[];

export default function AdminLeads() {
  const { user, userRole, loading: authLoading } = useAuth();
  const { toast } = useToast();
  const [filter, setFilter] = useState<EmployerLeadStatus | 'all'>('all');
  const [leads, setLeads] = useState<EmployerLeadDTO[]>([]);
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
      const res = await api.listEmployerLeads(status);
      if (stale()) return;
      setLeads(res);
    } catch (error) {
      if (stale()) return;
      setLoadError(error instanceof ApiError ? error.message : 'Impossible de charger les prospects.');
    } finally {
      if (!stale()) setLoading(false);
    }
  }, [status, beginLoad]);

  useEffect(() => {
    if (isAdmin) load();
  }, [isAdmin, load]);

  const changeStatus = async (lead: EmployerLeadDTO, next: EmployerLeadStatus) => {
    try {
      const updated = await api.updateEmployerLeadStatus(lead.id, next);
      // Sorti du filtre courant, le prospect quitte la liste affichée.
      setLeads((list) =>
        list.flatMap((l) => (l.id !== updated.id ? [l] : status && updated.status !== status ? [] : [updated])),
      );
      toast({ title: `${lead.company} : ${STATUS_LABELS[next]}` });
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Statut non modifié',
        description: error instanceof ApiError ? error.message : 'Réessayez dans un instant.',
      });
    }
  };

  const exportCsv = async () => {
    try {
      saveBlob(await api.exportEmployerLeadsCsv(status), 'prospects-employeurs.csv');
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Export impossible',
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
            <h1 className="text-2xl font-bold">Prospects employeurs</h1>
            <p className="text-sm text-muted-foreground">
              Demandes reçues depuis la page Employeurs, purgées après 3 ans sans contact.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Select value={filter} onValueChange={(v) => setFilter(v as EmployerLeadStatus | 'all')}>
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
            <Button variant="outline" onClick={exportCsv}>
              <Download className="w-4 h-4 mr-2" />
              Exporter en CSV
            </Button>
          </div>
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
          <Loader2 className="w-6 h-6 animate-spin" aria-label="Chargement des prospects" />
        ) : leads.length === 0 ? (
          <p className="text-muted-foreground">
            {filter === 'all' ? 'Aucun prospect pour le moment.' : 'Aucun prospect avec ce statut.'}
          </p>
        ) : (
          <ul className="space-y-3">
            {leads.map((lead) => (
              <li key={lead.id}>
                <Card>
                  <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
                    <div className="min-w-0">
                      <CardTitle className="text-lg">{lead.company}</CardTitle>
                      <p className="text-xs text-muted-foreground">
                        Reçu le {format(new Date(lead.created_at), 'dd/MM/yyyy HH:mm', { locale: fr })}
                        {lead.siret ? ` · SIRET ${lead.siret}` : ''}
                        {` · Source ${lead.source}`}
                      </p>
                    </div>
                    <Select
                      value={lead.status}
                      onValueChange={(v) => changeStatus(lead, v as EmployerLeadStatus)}
                    >
                      <SelectTrigger className="w-36" aria-label={`Statut de ${lead.company}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {STATUSES.map((s) => (
                          <SelectItem key={s} value={s}>
                            {STATUS_LABELS[s]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </CardHeader>
                  <CardContent className="space-y-1 text-sm">
                    <p>
                      {lead.contact_name} ·{' '}
                      <a href={`mailto:${lead.email}`} className="underline break-all">
                        {lead.email}
                      </a>
                      {lead.phone && (
                        <>
                          {' · '}
                          <a href={`tel:${lead.phone}`} className="underline">
                            {lead.phone}
                          </a>
                        </>
                      )}
                    </p>
                    <p>
                      {lead.employees} salariés{lead.sites ? ` · ${lead.sites}` : ''}
                    </p>
                    {lead.message && <p className="whitespace-pre-line text-muted-foreground">{lead.message}</p>}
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
