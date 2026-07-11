import { useEffect, useState, useCallback } from 'react';
import { Navigate } from 'react-router-dom';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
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
import { api } from '@/lib/api';
import { Loader2, ScrollText } from 'lucide-react';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';

interface AuditEntry {
  id: string;
  actor_email: string | null;
  actor_name: string | null;
  action: string;
  target_type: string;
  target_id: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
}

// Human labels + a colour hint for each recorded action.
const ACTION_LABELS: Record<string, { label: string; variant: 'default' | 'secondary' | 'destructive' | 'outline' }> = {
  'concierge.approve': { label: 'Conciergerie approuvée', variant: 'default' },
  'concierge.reject': { label: 'Conciergerie rejetée', variant: 'destructive' },
  'user.role_change': { label: 'Changement de rôle', variant: 'secondary' },
  'dispute.resolve': { label: 'Litige résolu', variant: 'default' },
  'dispute.reject': { label: 'Litige rejeté', variant: 'destructive' },
  'payout.run': { label: 'Reversements générés', variant: 'secondary' },
  'payout.process': { label: 'Reversement traité', variant: 'default' },
  'payout.retry': { label: 'Reversement relancé', variant: 'secondary' },
  'payout.cancel': { label: 'Reversement annulé', variant: 'destructive' },
  'concierge.create': { label: 'Conciergerie créée', variant: 'secondary' },
  'concierge.update': { label: 'Conciergerie modifiée', variant: 'outline' },
  'concierge.delete': { label: 'Conciergerie supprimée', variant: 'destructive' },
  'concierge.capacity_change': { label: 'Capacité modifiée', variant: 'outline' },
  'block.create': { label: 'Créneau bloqué', variant: 'secondary' },
  'block.delete': { label: 'Blocage retiré', variant: 'outline' },
  'auth.signup': { label: 'Inscription', variant: 'secondary' },
  'auth.login': { label: 'Connexion', variant: 'default' },
  'auth.login_failed': { label: 'Échec de connexion', variant: 'destructive' },
  'auth.account_locked': { label: 'Compte verrouillé', variant: 'destructive' },
  'auth.logout': { label: 'Déconnexion', variant: 'outline' },
  'auth.password_change': { label: 'Mot de passe changé', variant: 'secondary' },
  'auth.password_reset_requested': { label: 'Réinit. demandée', variant: 'outline' },
  'auth.password_reset_completed': { label: 'Réinit. effectuée', variant: 'secondary' },
  'auth.mfa_enabled': { label: '2FA activée', variant: 'default' },
  'auth.mfa_disabled': { label: '2FA désactivée', variant: 'destructive' },
};

const PAGE_SIZE = 100;

export default function AdminAudit() {
  const { user, userRole, loading: authLoading } = useAuth();
  const { toast } = useToast();
  const [logs, setLogs] = useState<AuditEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [action, setAction] = useState<string>('all');
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);

  const load = useCallback(
    async (a: string, off: number) => {
      setLoading(true);
      try {
        const res = await api.adminAuditLogs({
          action: a === 'all' ? undefined : a,
          limit: PAGE_SIZE,
          offset: off,
        });
        setLogs(res.logs);
        setTotal(res.total);
      } catch {
        toast({ variant: 'destructive', title: 'Erreur', description: "Impossible de charger le journal d'audit" });
      } finally {
        setLoading(false);
      }
    },
    [toast],
  );

  useEffect(() => {
    if (user && userRole === 'admin') load(action, offset);
  }, [user, userRole, action, offset, load]);

  if (authLoading || (loading && logs.length === 0 && userRole === 'admin')) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }
  if (!user || userRole !== 'admin') return <Navigate to="/" replace />;

  const summarize = (m: Record<string, unknown> | null): string => {
    if (!m) return '';
    return Object.entries(m)
      .filter(([, v]) => v !== null && v !== undefined && v !== '' && !Array.isArray(v))
      .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`)
      .join(' · ');
  };

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="admin" />
      <div className="container mx-auto px-4 py-8">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div className="flex items-center gap-3">
            <ScrollText className="w-7 h-7 text-bike-blue" />
            <div>
              <h1 className="text-4xl font-bold">Journal d'audit</h1>
              <p className="text-muted-foreground">Historique des actions sensibles des administrateurs</p>
            </div>
          </div>
          <Select
            value={action}
            onValueChange={(v) => {
              setOffset(0);
              setAction(v);
            }}
          >
            <SelectTrigger className="w-56" aria-label="Filtrer par action">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Toutes les actions</SelectItem>
              {Object.entries(ACTION_LABELS).map(([key, { label }]) => (
                <SelectItem key={key} value={key}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Actions</CardTitle>
            <CardDescription>
              {total} entrée{total > 1 ? 's' : ''}
              {total > PAGE_SIZE ? ` — affichage ${offset + 1}–${Math.min(offset + PAGE_SIZE, total)}` : ''}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {logs.length === 0 ? (
              <p className="text-center py-8 text-muted-foreground">Aucune action enregistrée.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-muted-foreground border-b">
                      <th className="py-2 pr-4 font-medium">Date</th>
                      <th className="py-2 pr-4 font-medium">Administrateur</th>
                      <th className="py-2 pr-4 font-medium">Action</th>
                      <th className="py-2 pr-4 font-medium">Cible</th>
                      <th className="py-2 font-medium">Détails</th>
                    </tr>
                  </thead>
                  <tbody>
                    {logs.map((l) => {
                      const meta = ACTION_LABELS[l.action] ?? { label: l.action, variant: 'outline' as const };
                      return (
                        <tr key={l.id} className="border-b last:border-0 align-top">
                          <td className="py-2 pr-4 whitespace-nowrap text-muted-foreground">
                            {format(new Date(l.created_at), 'dd/MM/yy HH:mm', { locale: fr })}
                          </td>
                          <td className="py-2 pr-4 whitespace-nowrap">{l.actor_name || l.actor_email || '—'}</td>
                          <td className="py-2 pr-4">
                            <Badge variant={meta.variant} className="text-xs">
                              {meta.label}
                            </Badge>
                          </td>
                          <td className="py-2 pr-4 whitespace-nowrap">
                            <span className="text-muted-foreground">{l.target_type}</span>
                            {l.target_id ? (
                              <span className="font-mono text-xs"> #{l.target_id.slice(0, 8)}</span>
                            ) : null}
                          </td>
                          <td className="py-2 text-muted-foreground break-words">{summarize(l.metadata)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {total > PAGE_SIZE && (
              <div className="flex items-center justify-between pt-4">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={offset === 0}
                  onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
                >
                  Précédent
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={offset + PAGE_SIZE >= total}
                  onClick={() => setOffset(offset + PAGE_SIZE)}
                >
                  Suivant
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
