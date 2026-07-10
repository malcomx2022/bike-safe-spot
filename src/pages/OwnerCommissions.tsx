import { useAuth } from '@/hooks/useAuth';
import { useCommissions } from '@/hooks/useCommissions';
import { Navigate } from 'react-router-dom';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Loader2, DollarSign, Clock, CheckCircle } from 'lucide-react';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import PayoutAccountCard from '@/components/PayoutAccountCard';

export default function OwnerCommissions() {
  const { user, userRole, loading: authLoading } = useAuth();
  const { commissions, loading } = useCommissions();

  if (authLoading || loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }

  if (!user || userRole !== 'owner') {
    return <Navigate to="/" replace />;
  }

  const myCommissions = commissions.filter(c => c.owner_id === user.id);
  const totalEarnings = myCommissions.reduce((sum, c) => sum + Number(c.owner_payout_amount), 0);
  const pendingAmount = myCommissions
    .filter(c => c.status === 'pending')
    .reduce((sum, c) => sum + Number(c.owner_payout_amount), 0);
  const paidAmount = myCommissions
    .filter(c => c.status === 'paid')
    .reduce((sum, c) => sum + Number(c.owner_payout_amount), 0);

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
    };

    return <Badge variant={variants[status] || 'default'}>{labels[status] || status}</Badge>;
  };

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="owner" />
      <div className="container mx-auto px-4 py-8">
        <div className="mb-8">
          <h1 className="text-4xl font-bold mb-2">Mes Revenus</h1>
          <p className="text-muted-foreground">Suivez vos paiements et commissions</p>
        </div>

        <div className="mb-8">
          <PayoutAccountCard />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Total Revenus</CardTitle>
              <DollarSign className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{totalEarnings.toFixed(2)} €</div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">En Attente</CardTitle>
              <Clock className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{pendingAmount.toFixed(2)} €</div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Payé</CardTitle>
              <CheckCircle className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{paidAmount.toFixed(2)} €</div>
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Historique des Paiements</CardTitle>
            <CardDescription>Liste de tous vos paiements</CardDescription>
          </CardHeader>
          <CardContent>
            {myCommissions.length === 0 ? (
              <p className="text-muted-foreground text-center py-8">Aucun paiement enregistré</p>
            ) : (
              <div className="space-y-4">
                {myCommissions.map((commission) => (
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
                    <div className="grid grid-cols-2 gap-4 text-sm mt-4">
                      <div>
                        <p className="text-muted-foreground">Votre paiement</p>
                        <p className="font-semibold text-lg">{Number(commission.owner_payout_amount).toFixed(2)} €</p>
                      </div>
                      <div>
                        <p className="text-muted-foreground">Commission plateforme</p>
                        <p className="font-semibold">{Number(commission.platform_amount).toFixed(2)} € ({(commission.commission_rate * 100).toFixed(1)}%)</p>
                      </div>
                    </div>
                    {commission.paid_at && (
                      <p className="text-xs text-muted-foreground mt-2">
                        Payé le {format(new Date(commission.paid_at), 'dd MMMM yyyy à HH:mm', { locale: fr })}
                      </p>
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
