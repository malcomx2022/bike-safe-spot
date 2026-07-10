import { useEffect, useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { useCommissions } from '@/hooks/useCommissions';
import { Navigate } from 'react-router-dom';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Loader2, DollarSign, TrendingUp, Users } from 'lucide-react';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';

export default function AdminCommissions() {
  const { user, userRole, loading: authLoading } = useAuth();
  const { commissions, settings, history, loading, updateSettings, markAsPaid, refund, loadHistory } =
    useCommissions('admin');
  const [newRate, setNewRate] = useState('');
  const [newFee, setNewFee] = useState('');

  useEffect(() => {
    if (user && userRole === 'admin') loadHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, userRole]);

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

  const handleUpdateRate = async () => {
    const rate = parseFloat(newRate) / 100;
    const fee = newFee ? parseFloat(newFee) : (settings?.fixed_fee ?? 0);
    if (rate >= 0 && rate <= 1 && fee >= 0) {
      await updateSettings(rate, fee);
      setNewRate('');
      setNewFee('');
    }
  };

  const totalCommissions = commissions.reduce((sum, c) => sum + Number(c.platform_amount), 0);
  const paidCommissions = commissions.filter(c => c.status === 'paid').length;
  const pendingCommissions = commissions.filter(c => c.status === 'pending').length;

  const getStatusBadge = (status: string) => {
    const variants: Record<string, 'default' | 'secondary' | 'destructive' | 'outline'> = {
      pending: 'default',
      paid: 'default',
      cancelled: 'destructive',
    };
    
    const labels: { [key: string]: string } = {
      pending: 'En attente',
      paid: 'Payé',
      cancelled: 'Annulé',
      refunded: 'Remboursé',
    };
    if (status === 'refunded') return <Badge variant="destructive">Remboursé</Badge>;
    return <Badge variant={variants[status] || 'default'}>{labels[status] || status}</Badge>;
  };

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="admin" />
      <div className="container mx-auto px-4 py-8">
        <div className="mb-8">
          <h1 className="text-4xl font-bold mb-2">Gestion des Commissions</h1>
          <p className="text-muted-foreground">Gérez les taux de commission et suivez les paiements</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Total Commissions</CardTitle>
              <DollarSign className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{totalCommissions.toFixed(2)} €</div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Commissions Payées</CardTitle>
              <TrendingUp className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{paidCommissions}</div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">En Attente</CardTitle>
              <Users className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{pendingCommissions}</div>
            </CardContent>
          </Card>
        </div>

        <Card className="mb-8">
          <CardHeader>
            <CardTitle>Paramètres de Commission</CardTitle>
            <CardDescription>
              Taux actuel : {settings ? (settings.commission_rate * 100).toFixed(1) : '15'}% + frais fixe{' '}
              {settings ? Number(settings.fixed_fee).toFixed(2) : '0.00'} € par réservation
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap gap-4 items-end">
              <div className="flex-1 min-w-[140px]">
                <Label htmlFor="rate">Nouveau taux (%)</Label>
                <Input
                  id="rate"
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  value={newRate}
                  onChange={(e) => setNewRate(e.target.value)}
                  placeholder={settings ? (settings.commission_rate * 100).toFixed(1) : 'Ex: 15'}
                />
              </div>
              <div className="flex-1 min-w-[140px]">
                <Label htmlFor="fee">Frais fixe (€)</Label>
                <Input
                  id="fee"
                  type="number"
                  min="0"
                  step="0.01"
                  value={newFee}
                  onChange={(e) => setNewFee(e.target.value)}
                  placeholder={settings ? Number(settings.fixed_fee).toFixed(2) : 'Ex: 0.50'}
                />
              </div>
              <Button onClick={handleUpdateRate} disabled={!newRate && !newFee}>
                Nouvelle version
              </Button>
            </div>
            {history.length > 1 && (
              <div className="mt-6">
                <p className="text-sm font-medium mb-2">Historique des taux</p>
                <ul className="space-y-1 text-sm text-muted-foreground">
                  {history.map((h) => (
                    <li key={h.id} className="flex items-center gap-2">
                      {h.is_active && <Badge variant="default" className="h-5">actif</Badge>}
                      <span>
                        {(h.commission_rate * 100).toFixed(1)}% + {Number(h.fixed_fee).toFixed(2)} €
                        {h.created_at ? ` — ${format(new Date(h.created_at), 'dd MMM yyyy', { locale: fr })}` : ''}
                        {h.description ? ` (${h.description})` : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Liste des Commissions</CardTitle>
            <CardDescription>Historique de toutes les commissions</CardDescription>
          </CardHeader>
          <CardContent>
            {commissions.length === 0 ? (
              <p className="text-muted-foreground text-center py-8">Aucune commission enregistrée</p>
            ) : (
              <div className="space-y-4">
                {commissions.map((commission) => (
                  <div key={commission.id} className="border rounded-lg p-4">
                    <div className="flex justify-between items-start mb-2">
                      <div>
                        <p className="font-semibold">Réservation #{commission.reservation_id.slice(0, 8)}</p>
                        <p className="text-sm text-muted-foreground">
                          {format(new Date(commission.created_at), 'dd MMMM yyyy', { locale: fr })}
                        </p>
                      </div>
                      {getStatusBadge(commission.status)}
                    </div>
                    <div className="grid grid-cols-3 gap-4 text-sm mt-4">
                      <div>
                        <p className="text-muted-foreground">Commission plateforme</p>
                        <p className="font-semibold">{Number(commission.platform_amount).toFixed(2)} €</p>
                      </div>
                      <div>
                        <p className="text-muted-foreground">Paiement propriétaire</p>
                        <p className="font-semibold">{Number(commission.owner_payout_amount).toFixed(2)} €</p>
                      </div>
                      <div>
                        <p className="text-muted-foreground">Taux</p>
                        <p className="font-semibold">{(commission.commission_rate * 100).toFixed(1)}%</p>
                      </div>
                    </div>
                    {commission.status === 'pending' && (
                      <div className="mt-4 flex gap-2">
                        <Button onClick={() => markAsPaid(commission.id)} variant="outline" size="sm">
                          Marquer comme payé
                        </Button>
                        <Button onClick={() => refund(commission.reservation_id)} variant="ghost" size="sm">
                          Rembourser
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
