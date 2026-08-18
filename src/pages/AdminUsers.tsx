import { useEffect, useState } from "react";
import Navigation from "@/components/Navigation";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import { Navigate } from "react-router-dom";
import { Users, Search } from "lucide-react";
import type { AdminUserDTO } from '@/lib/apiTypes';

export default function AdminUsers() {
  const { toast } = useToast();
  const { user, userRole, loading: authLoading } = useAuth();
  const [users, setUsers] = useState<AdminUserDTO[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    const data = await api.adminUsers();
    setUsers(data || []);
    setLoading(false);
  };

  useEffect(() => {
    if (user && userRole === 'admin') load();
  }, [user, userRole]);

  const toggleActive = async (target: AdminUserDTO) => {
    const suspending = target.is_active;
    if (suspending && !window.confirm(`Suspendre le compte ${target.email} ? Ses sessions seront fermées.`)) {
      return;
    }
    try {
      await api.setUserActive(target.id, !target.is_active);
      toast({ title: suspending ? "Compte suspendu" : "Compte réactivé" });
      load();
    } catch (error) {
      toast({ variant: "destructive", title: "Erreur", description: (error as Error).message });
    }
  };

  const updateRole = async (userId: string, newRole: string) => {
    try {
      await api.setUserRole(userId, newRole as 'cyclist' | 'owner' | 'admin');
      toast({ title: "Rôle mis à jour" });
      load();
    } catch (error) {
      toast({ variant: "destructive", title: "Erreur", description: error.message });
    }
  };

  const filtered = users.filter((u) =>
    (u.email || "").toLowerCase().includes(search.toLowerCase()) ||
    (u.full_name || "").toLowerCase().includes(search.toLowerCase())
  );

  if (authLoading) {
    return <div className="min-h-screen flex items-center justify-center"><div className="w-10 h-10 border-4 border-primary border-t-transparent rounded-full animate-spin" /></div>;
  }
  if (!user || userRole !== 'admin') return <Navigate to="/" replace />;

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="admin" />
      <div className="max-w-6xl mx-auto p-6 space-y-6">
        <div className="flex items-center gap-3">
          <Users className="w-7 h-7" />
          <h1 className="text-3xl font-bold">Utilisateurs ({users.length})</h1>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
          <Input placeholder="Rechercher par email ou nom…" value={search} onChange={(e) => setSearch(e.target.value)} className="pl-10" />
        </div>

        {loading ? <p>Chargement…</p> : (
          <div className="grid gap-3">
            {filtered.map((u) => (
              <Card key={u.id}>
                <CardContent className="p-4 flex items-center justify-between gap-4">
                  <div>
                    <p className="font-semibold">{u.full_name || "—"}</p>
                    <p className="text-sm text-muted-foreground">{u.email}</p>
                    {!u.is_active && (
                      <Badge variant="destructive" className="mt-1">Suspendu</Badge>
                    )}
                  </div>
                  <div className="flex items-center gap-3">
                    <Badge variant="outline">{u.role}</Badge>
                    <Select value={u.role} onValueChange={(v) => updateRole(u.id, v)}>
                      <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="cyclist">Cycliste</SelectItem>
                        <SelectItem value="owner">Propriétaire</SelectItem>
                        <SelectItem value="admin">Administrateur</SelectItem>
                      </SelectContent>
                    </Select>
                    <Button
                      variant={u.is_active ? "destructive" : "outline"}
                      size="sm"
                      disabled={u.id === user.id}
                      title={u.id === user.id ? "Vous ne pouvez pas suspendre votre propre compte" : undefined}
                      onClick={() => toggleActive(u)}
                    >
                      {u.is_active ? "Suspendre" : "Réactiver"}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
