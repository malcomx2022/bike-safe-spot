import { useEffect, useState, useCallback } from 'react';
import { Navigate } from 'react-router-dom';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';
import { api, ApiError, saveBlob } from '@/lib/api';
import type { AuditLogsDTO } from '@/lib/apiTypes';
import {
  ACTOR_ROLE_LABELS,
  AUDIT_GROUPS,
  AUDIT_TARGET_TYPES,
  actionsInGroup,
  auditAction,
  summarizeMetadata,
} from '@/lib/auditActions';
import { Loader2, ScrollText, Download, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import { useStaleGuard } from '@/hooks/useStaleGuard';

const PAGE_SIZE = 100;

export default function AdminAudit() {
  const { user, userRole, loading: authLoading } = useAuth();
  const { toast } = useToast();
  const [data, setData] = useState<AuditLogsDTO | null>(null);
  const [action, setAction] = useState('all');
  const [targetType, setTargetType] = useState('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const filters = {
    action: action === 'all' ? undefined : action,
    target_type: targetType === 'all' ? undefined : targetType,
    from: from || undefined,
    // Date de fin inclusive : filtrer « au 20/08 » sans cela écartait toute la
    // journée du 20, c'est-à-dire précisément les entrées qu'on vient chercher.
    to: to ? `${to}T23:59:59.999Z` : undefined,
  };

  const beginLoad = useStaleGuard();
  const load = useCallback(async (params: typeof filters, offset: number) => {
    const stale = beginLoad();
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api.adminAuditLogs({ ...params, limit: PAGE_SIZE, offset });
      if (stale()) return;
      setData(res);
    } catch (error) {
      if (stale()) return;
      // Un toast fugace laissait un tableau vide indiscernable d'un journal
      // vide — sur un journal d'audit, la nuance n'est pas cosmétique.
      setLoadError(
        error instanceof ApiError ? error.message : "Impossible de charger le journal d'audit.",
      );
    } finally {
      if (!stale()) setLoading(false);
    }
  }, [beginLoad]);

  const userId = user?.id;
  useEffect(() => {
    if (!userId || userRole !== 'admin') return;
    load(
      {
        action: action === 'all' ? undefined : action,
        target_type: targetType === 'all' ? undefined : targetType,
        from: from || undefined,
        to: to ? `${to}T23:59:59.999Z` : undefined,
      },
      page * PAGE_SIZE,
    );
  }, [userId, userRole, action, targetType, from, to, page, load]);

  // Tout changement de filtre ramène en première page : rester page 40 d'un
  // filtre qui ne rend que trois entrées afficherait une liste vide.
  const onFilterChange = (apply: () => void) => {
    setPage(0);
    apply();
  };

  if (authLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }
  if (!user || userRole !== 'admin') return <Navigate to="/" replace />;

  const exportCsv = async () => {
    setExporting(true);
    try {
      saveBlob(await api.exportAuditLogsCsv(filters), 'journal-audit.csv');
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

  const total = data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const firstRow = total === 0 ? 0 : page * PAGE_SIZE + 1;
  const lastRow = Math.min(total, (page + 1) * PAGE_SIZE);
  const hasFilter = action !== 'all' || targetType !== 'all' || !!from || !!to;

  const resetFilters = () => {
    setPage(0);
    setAction('all');
    setTargetType('all');
    setFrom('');
    setTo('');
  };

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="admin" />
      <main id="contenu" className="container mx-auto px-4 py-8">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div className="flex items-center gap-3">
            <ScrollText className="w-7 h-7 text-bike-blue" />
            <div>
              <h1 className="text-4xl font-bold">Journal d'audit</h1>
              {/* Le journal enregistre aussi les actions des propriétaires et
                  les connexions de tout compte : l'annoncer « actions des
                  administrateurs » en donnait une lecture fausse. */}
              <p className="text-muted-foreground">
                Actions sensibles et événements de sécurité, tous rôles confondus
              </p>
            </div>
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

        <Card className="mb-6">
          <CardContent className="flex flex-wrap items-end gap-4 p-4">
            <div className="space-y-1">
              <Label htmlFor="audit-action">Action</Label>
              <Select value={action} onValueChange={(v) => onFilterChange(() => setAction(v))}>
                <SelectTrigger id="audit-action" className="w-64" aria-label="Action">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="max-h-80">
                  <SelectItem value="all">Toutes les actions</SelectItem>
                  {AUDIT_GROUPS.map((group) => (
                    <SelectGroup key={group}>
                      <SelectLabel>{group}</SelectLabel>
                      {actionsInGroup(group).map(([key, { label }]) => (
                        <SelectItem key={key} value={key}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="audit-target">Type de cible</Label>
              <Select
                value={targetType}
                onValueChange={(v) => onFilterChange(() => setTargetType(v))}
              >
                <SelectTrigger id="audit-target" className="w-48" aria-label="Type de cible">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Toutes les cibles</SelectItem>
                  {Object.entries(AUDIT_TARGET_TYPES).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="audit-from">Du</Label>
              <Input
                id="audit-from"
                type="date"
                className="w-40"
                value={from}
                onChange={(e) => onFilterChange(() => setFrom(e.target.value))}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="audit-to">Au</Label>
              <Input
                id="audit-to"
                type="date"
                className="w-40"
                value={to}
                onChange={(e) => onFilterChange(() => setTo(e.target.value))}
              />
            </div>
            {hasFilter && (
              <Button variant="ghost" onClick={resetFilters} className="flex items-center gap-2">
                <X className="w-4 h-4" />
                Réinitialiser
              </Button>
            )}
            <p className="text-xs text-muted-foreground ml-auto max-w-xs text-right">
              L'export CSV reprend les filtres affichés.
              {data && data.total > data.export_limit && (
                <>
                  {' '}
                  Il est plafonné aux {data.export_limit.toLocaleString('fr-FR')} entrées les plus
                  récentes : affinez la période pour tout exporter.
                </>
              )}
            </p>
          </CardContent>
        </Card>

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
                  <CardTitle>Actions</CardTitle>
                  <CardDescription>
                    {total === 0 ? 'Aucune entrée' : `Entrées ${firstRow} à ${lastRow} sur ${total}`}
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
              {data.logs.length === 0 ? (
                <p className="text-center py-8 text-muted-foreground">
                  {hasFilter
                    ? 'Aucune entrée ne correspond à ces filtres.'
                    : 'Aucune action enregistrée.'}
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-muted-foreground border-b">
                        <th className="py-2 pr-4 font-medium">Date</th>
                        <th className="py-2 pr-4 font-medium">Acteur</th>
                        <th className="py-2 pr-4 font-medium">Action</th>
                        <th className="py-2 pr-4 font-medium">Cible</th>
                        <th className="py-2 pr-4 font-medium">Adresse IP</th>
                        <th className="py-2 font-medium">Détails</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.logs.map((l) => {
                        const meta = auditAction(l.action);
                        const role = l.actor_role
                          ? (ACTOR_ROLE_LABELS[l.actor_role] ?? l.actor_role)
                          : null;
                        return (
                          <tr key={l.id} className="border-b last:border-0 align-top">
                            <td className="py-2 pr-4 whitespace-nowrap text-muted-foreground">
                              {format(new Date(l.created_at), 'dd/MM/yy HH:mm', { locale: fr })}
                            </td>
                            <td className="py-2 pr-4">
                              <div className="whitespace-nowrap">
                                {l.actor_name || l.actor_email || 'Compte supprimé'}
                              </div>
                              {role && (
                                <div className="text-xs text-muted-foreground">{role}</div>
                              )}
                            </td>
                            <td className="py-2 pr-4">
                              <Badge variant={meta.variant} className="text-xs">
                                {meta.label}
                              </Badge>
                            </td>
                            <td className="py-2 pr-4 whitespace-nowrap">
                              <span className="text-muted-foreground">
                                {AUDIT_TARGET_TYPES[l.target_type] ?? l.target_type}
                              </span>
                              {l.target_id ? (
                                <span className="font-mono text-xs"> #{l.target_id.slice(0, 8)}</span>
                              ) : null}
                            </td>
                            {/* L'IP est enregistrée depuis toujours et n'était
                                affichée nulle part : sans elle, un « Échec de
                                connexion » ne dit pas d'où il vient. */}
                            <td className="py-2 pr-4 font-mono text-xs text-muted-foreground">
                              {l.ip ?? '—'}
                            </td>
                            <td className="py-2 text-muted-foreground break-words">
                              {summarizeMetadata(l.metadata)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </main>
    </div>
  );
}
