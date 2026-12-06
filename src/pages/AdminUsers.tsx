import { useCallback, useEffect, useRef, useState } from 'react';
import Navigation from '@/components/Navigation';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api, ApiError } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/hooks/useAuth';
import { Navigate } from 'react-router-dom';
import { Users, Search, Loader2, ShieldAlert } from 'lucide-react';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import { roleLabel } from '@/lib/roles';
import type { AdminUserDTO } from '@/lib/apiTypes';
import ListPager from '@/components/ListPager';

type RoleValue = 'cyclist' | 'owner' | 'admin';

const ROLE_OPTIONS: { value: RoleValue; label: string }[] = [
  { value: 'cyclist', label: 'Cycliste' },
  { value: 'owner', label: 'Propriétaire' },
  { value: 'admin', label: 'Administrateur' },
];

/** Comptes par page (lot C : recherche, filtre et pagination côté serveur). */
export const USERS_PAGE_SIZE = 25;
/** Délai avant d'envoyer la recherche saisie : une requête par pause, pas par touche. */
export const SEARCH_DEBOUNCE_MS = 300;

/** Un compte effacé (RGPD) est conservé pour les lignes comptables : il ne se pilote plus. */
const isErased = (u: AdminUserDTO) => u.deleted_at != null;

export default function AdminUsers() {
  const { toast } = useToast();
  const { user, userRole, loading: authLoading } = useAuth();
  const [users, setUsers] = useState<AdminUserDTO[]>([]);
  const [total, setTotal] = useState(0);
  const [activeCount, setActiveCount] = useState(0);
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const loadSeq = useRef(0);
  const [roleFilter, setRoleFilter] = useState<'all' | RoleValue>('all');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [suspending, setSuspending] = useState<AdminUserDTO | null>(null);
  const [suspendReason, setSuspendReason] = useState('');
  const [roleChange, setRoleChange] = useState<{ target: AdminUserDTO; role: RoleValue } | null>(null);

  // La recherche part après une pause de frappe ; le minuteur est annulé à chaque touche et au démontage.
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(search.trim());
      setPage(0);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  const load = useCallback(async () => {
    // Une réponse plus ancienne (recherche ou page précédente) n'écrase jamais la plus récente.
    const seq = ++loadSeq.current;
    setLoadError(null);
    try {
      const data = await api.adminUsers({
        q: query || undefined,
        role: roleFilter === 'all' ? undefined : roleFilter,
        limit: USERS_PAGE_SIZE,
        offset: page * USERS_PAGE_SIZE,
      });
      if (seq !== loadSeq.current) return;
      setUsers(data.users);
      setTotal(data.total);
      setActiveCount(data.active);
    } catch (error) {
      if (seq !== loadSeq.current) return;
      // Sans ce `catch`, `setLoading(false)` n'était jamais atteint : la page
      // restait bloquée sur « Chargement… » et le rejet partait non géré.
      setLoadError(
        error instanceof ApiError ? error.message : 'Impossible de charger les utilisateurs.',
      );
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [query, roleFilter, page]);

  // Dépendre de l'identifiant, pas de l'objet `user`.
  const userId = user?.id;
  useEffect(() => {
    if (userId && userRole === 'admin') load();
  }, [userId, userRole, load]);

  const confirmSuspend = async () => {
    if (!suspending) return;
    setBusyId(suspending.id);
    try {
      // Le motif est consigné au journal d'audit : une suspension sans
      // justification y arrivait jusqu'ici avec des métadonnées vides.
      await api.setUserActive(suspending.id, false, suspendReason.trim() || undefined);
      toast({ title: 'Compte suspendu', description: `${suspending.email} — sessions fermées.` });
      setSuspending(null);
      setSuspendReason('');
      await load();
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Erreur',
        description: error instanceof ApiError ? error.message : 'Suspension impossible',
      });
    } finally {
      setBusyId(null);
    }
  };

  const reactivate = async (target: AdminUserDTO) => {
    setBusyId(target.id);
    try {
      await api.setUserActive(target.id, true);
      toast({ title: 'Compte réactivé' });
      await load();
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Erreur',
        description: error instanceof ApiError ? error.message : 'Réactivation impossible',
      });
    } finally {
      setBusyId(null);
    }
  };

  const confirmRoleChange = async () => {
    if (!roleChange) return;
    setBusyId(roleChange.target.id);
    try {
      await api.setUserRole(roleChange.target.id, roleChange.role);
      toast({
        title: 'Rôle mis à jour',
        description: `${roleChange.target.email} — ${roleLabel(roleChange.role)}.`,
      });
      setRoleChange(null);
      await load();
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Erreur',
        description: error instanceof ApiError ? error.message : 'Changement de rôle impossible',
      });
    } finally {
      setBusyId(null);
    }
  };

  // Les comptes effacés restent listés (une ligne comptable peut y renvoyer)
  // mais ne sont pas des utilisateurs de la plateforme : hors du compteur
  // (`active`, compté par le serveur sur toute la plateforme).
  const filtered = users;

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }
  if (!user || userRole !== 'admin') return <Navigate to="/" replace />;

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="admin" />
      <main id="contenu" className="max-w-6xl mx-auto p-6 space-y-6">
        <div className="flex items-center gap-3">
          <Users className="w-7 h-7" />
          <h1 className="text-3xl font-bold">Utilisateurs ({activeCount})</h1>
        </div>

        <div className="flex flex-wrap gap-3">
          <div className="relative flex-1 min-w-[16rem]">
            <Search className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
            <Input
              aria-label="Rechercher un utilisateur"
              placeholder="Rechercher par email ou nom…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-10"
            />
          </div>
          <Select value={roleFilter} onValueChange={(v) => {
              setRoleFilter(v as 'all' | RoleValue);
              setPage(0);
            }}>
            <SelectTrigger className="w-52" aria-label="Filtrer par rôle">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Tous les rôles</SelectItem>
              {ROLE_OPTIONS.map((r) => (
                <SelectItem key={r.value} value={r.value}>
                  {r.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {loading ? (
          <div className="flex justify-center py-12">
            <Loader2 className="w-6 h-6 animate-spin" />
          </div>
        ) : loadError ? (
          <div className="space-y-3 py-8 text-center">
            <p className="text-muted-foreground">{loadError}</p>
            <Button variant="outline" onClick={load}>
              Réessayer
            </Button>
          </div>
        ) : filtered.length === 0 ? (
          <p className="text-muted-foreground py-8 text-center">
            Aucun utilisateur ne correspond à cette recherche.
          </p>
        ) : (
          <div className="grid gap-3">
            {filtered.map((u) => {
              const erased = isErased(u);
              const isSelf = u.id === user.id;
              const busy = busyId === u.id;
              return (
                <Card key={u.id} className={erased ? 'opacity-70' : undefined}>
                  <CardContent className="p-4 flex flex-wrap items-center justify-between gap-4">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-semibold">{u.full_name || '—'}</p>
                        {isSelf && <Badge variant="secondary">Vous</Badge>}
                        {erased && <Badge variant="outline">Compte supprimé</Badge>}
                        {!erased && !u.is_active && <Badge variant="destructive">Suspendu</Badge>}
                        {!erased && !u.email_verified && (
                          <Badge variant="outline">Email non vérifié</Badge>
                        )}
                        {u.mfa_enabled && <Badge variant="outline">2FA</Badge>}
                      </div>
                      <p className="text-sm text-muted-foreground break-all">{u.email}</p>
                      <p className="text-xs text-muted-foreground mt-1">
                        {roleLabel(u.role)} · inscrit le{' '}
                        {format(new Date(u.created_at), 'd MMM yyyy', { locale: fr })}
                        {erased &&
                          u.deleted_at &&
                          ` · supprimé le ${format(new Date(u.deleted_at), 'd MMM yyyy', { locale: fr })}`}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <Select
                        value={u.role}
                        disabled={erased || isSelf || busy}
                        onValueChange={(v) => setRoleChange({ target: u, role: v as RoleValue })}
                      >
                        <SelectTrigger className="w-44" aria-label={`Rôle de ${u.email}`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {ROLE_OPTIONS.map((r) => (
                            <SelectItem key={r.value} value={r.value}>
                              {r.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Button
                        variant={u.is_active ? 'destructive' : 'outline'}
                        size="sm"
                        // Un admin qui se retire ses propres droits ne peut plus
                        // se les rendre : le serveur refuse les deux actions.
                        disabled={erased || isSelf || busy}
                        title={
                          erased
                            ? 'Ce compte a été supprimé'
                            : isSelf
                              ? 'Vous ne pouvez pas agir sur votre propre compte'
                              : undefined
                        }
                        onClick={() => (u.is_active ? setSuspending(u) : reactivate(u))}
                      >
                        {busy && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                        {u.is_active ? 'Suspendre' : 'Réactiver'}
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
            <ListPager page={page} pageSize={USERS_PAGE_SIZE} total={total} onPageChange={setPage} />
          </div>
        )}
      </main>

      <Dialog
        open={!!suspending}
        onOpenChange={(o) => {
          if (!o) {
            setSuspending(null);
            setSuspendReason('');
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Suspendre le compte</DialogTitle>
            <DialogDescription>
              {suspending?.email} perdra l'accès immédiatement : ses sessions ouvertes sont
              fermées et il ne pourra plus se connecter. La suspension est réversible.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="suspend-reason">Motif (consigné au journal d'audit)</Label>
            <Textarea
              id="suspend-reason"
              rows={3}
              value={suspendReason}
              onChange={(e) => setSuspendReason(e.target.value)}
              placeholder="Abus signalé, demande du support…"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSuspending(null)}>
              Annuler
            </Button>
            <Button
              variant="destructive"
              onClick={confirmSuspend}
              disabled={busyId === suspending?.id}
            >
              {busyId === suspending?.id && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              Confirmer la suspension
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!roleChange} onOpenChange={(o) => !o && setRoleChange(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Changer le rôle</DialogTitle>
            <DialogDescription>
              {roleChange?.target.email} passe de {roleLabel(roleChange?.target.role)} à{' '}
              {roleLabel(roleChange?.role)}. Le changement prend effet immédiatement, sur toutes
              ses requêtes en cours.
            </DialogDescription>
            {roleChange?.role === 'admin' && (
              <p className="flex items-start gap-2 text-sm text-destructive">
                <ShieldAlert className="w-4 h-4 mt-0.5 shrink-0" />
                Un administrateur accède à l'ensemble des comptes, des paiements et de la
                comptabilité de la plateforme.
              </p>
            )}
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRoleChange(null)}>
              Annuler
            </Button>
            <Button onClick={confirmRoleChange} disabled={busyId === roleChange?.target.id}>
              {busyId === roleChange?.target.id && (
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              )}
              Confirmer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
