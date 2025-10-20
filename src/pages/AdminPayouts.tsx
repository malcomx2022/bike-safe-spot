import { useState, useEffect } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { useCommissions, Commission } from '@/hooks/useCommissions';
import { Navigate } from 'react-router-dom';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Loader2, DollarSign, TrendingUp, Clock, CheckCircle, AlertCircle } from 'lucide-react';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/hooks/use-toast';

interface CommissionWithDetails extends Commission {
  owner_name?: string;
  owner_email?: string;
  concierge_name?: string;
}

export default function AdminPayouts() {
  const { user, userRole, loading: authLoading } = useAuth();
  const { commissions, loading, markAsPaid, refetch } = useCommissions();
  const { toast } = useToast();
  const [commissionsWithDetails, setCommissionsWithDetails] = useState<CommissionWithDetails[]>([]);
  const [loadingDetails, setLoadingDetails] = useState(true);

  useEffect(() => {
    if (!loading && commissions.length > 0) {
      fetchCommissionDetails();
    } else if (!loading) {
      setLoadingDetails(false);
    }
  }, [commissions, loading]);

  const fetchCommissionDetails = async () => {
    try {
      const enrichedCommissions = await Promise.all(
        commissions.map(async (commission) => {
          // Fetch owner profile
          const { data: profile } = await supabase
            .from('profiles')
            .select('full_name, email')
            .eq('id', commission.owner_id)
            .single();

          // Fetch reservation and concierge details
          const { data: reservation } = await supabase
            .from('reservations')
            .select('concierge_id')
            .eq('id', commission.reservation_id)
            .single();

          let conciergeName = '';
          if (reservation) {
            const { data: concierge } = await supabase
              .from('concierge_services')
              .select('name')
              .eq('id', reservation.concierge_id)
              .single();
            conciergeName = concierge?.name || '';
          }

          return {
            ...commission,
            owner_name: profile?.full_name || 'Inconnu',
            owner_email: profile?.email || '',
            concierge_name: conciergeName,
          };
        })
      );
      setCommissionsWithDetails(enrichedCommissions);
    } catch (error) {
      console.error('Error fetching commission details:', error);
    } finally {
      setLoadingDetails(false);
    }
  };

  if (authLoading || loading || loadingDetails) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }

  if (!user || userRole !== 'admin') {
    return <Navigate to="/" replace />;
  }

  const pendingPayouts = commissionsWithDetails.filter(c => c.status === 'pending');
  const paidPayouts = commissionsWithDetails.filter(c => c.status === 'paid');
  
  const totalPending = pendingPayouts.reduce((sum, c) => sum + Number(c.owner_payout_amount), 0);
  const totalPaid = paidPayouts.reduce((sum, c) => sum + Number(c.owner_payout_amount), 0);
  const totalCommission = commissionsWithDetails.reduce((sum, c) => sum + Number(c.platform_amount), 0);

  const handleMarkAsPaid = async (commissionId: string) => {
    await markAsPaid(commissionId);
    await fetchCommissionDetails();
  };

  const handleBatchPayout = async () => {
    try {
      const updates = pendingPayouts.map(payout => 
        supabase
          .from('commissions')
          .update({ 
            status: 'paid',
            paid_at: new Date().toISOString()
          })
          .eq('id', payout.id)
      );

      await Promise.all(updates);

      toast({
        title: "Succès",
        description: `${pendingPayouts.length} reversements marqués comme payés`,
      });

      refetch();
      await fetchCommissionDetails();
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Erreur",
        description: "Impossible de traiter les paiements groupés",
      });
    }
  };

  const getStatusBadge = (status: string) => {
    const config = {
      pending: { variant: 'default' as const, label: 'En attente', icon: Clock },
      paid: { variant: 'default' as const, label: 'Payé', icon: CheckCircle },
      cancelled: { variant: 'destructive' as const, label: 'Annulé', icon: AlertCircle },
    };
    
    const { variant, label, icon: Icon } = config[status as keyof typeof config] || config.pending;

    return (
      <Badge variant={variant} className="flex items-center gap-1">
        <Icon className="w-3 h-3" />
        {label}
      </Badge>
    );
  };

  const PayoutCard = ({ payout, showActions = false }: { payout: CommissionWithDetails; showActions?: boolean }) => (
    <div className="border rounded-lg p-4 hover:bg-accent/50 transition-colors">
      <div className="flex justify-between items-start mb-3">
        <div className="flex-1">
          <div className="flex items-center gap-2 mb-1">
            <p className="font-semibold">{payout.owner_name}</p>
            {getStatusBadge(payout.status)}
          </div>
          <p className="text-sm text-muted-foreground">{payout.owner_email}</p>
          <p className="text-xs text-muted-foreground mt-1">
            {payout.concierge_name}
          </p>
        </div>
        <div className="text-right">
          <p className="text-2xl font-bold text-primary">{Number(payout.owner_payout_amount).toFixed(2)} €</p>
          <p className="text-xs text-muted-foreground">
            Commission: {Number(payout.platform_amount).toFixed(2)} €
          </p>
        </div>
      </div>
      
      <div className="flex justify-between items-center text-xs text-muted-foreground">
        <span>Réservation #{payout.reservation_id.slice(0, 8)}</span>
        <span>{format(new Date(payout.created_at), 'dd MMM yyyy', { locale: fr })}</span>
      </div>

      {payout.paid_at && (
        <p className="text-xs text-muted-foreground mt-2">
          Payé le {format(new Date(payout.paid_at), 'dd MMMM yyyy à HH:mm', { locale: fr })}
        </p>
      )}

      {showActions && payout.status === 'pending' && (
        <Button 
          onClick={() => handleMarkAsPaid(payout.id)}
          className="mt-3 w-full"
          size="sm"
        >
          Marquer comme payé
        </Button>
      )}
    </div>
  );

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="admin" />
      <div className="container mx-auto px-4 py-8">
        <div className="mb-8">
          <h1 className="text-4xl font-bold mb-2">Tableau de Bord Reversements</h1>
          <p className="text-muted-foreground">Gérez les paiements aux propriétaires</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">À Reverser</CardTitle>
              <Clock className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-orange-600">{totalPending.toFixed(2)} €</div>
              <p className="text-xs text-muted-foreground mt-1">{pendingPayouts.length} paiements en attente</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Total Reversé</CardTitle>
              <CheckCircle className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-green-600">{totalPaid.toFixed(2)} €</div>
              <p className="text-xs text-muted-foreground mt-1">{paidPayouts.length} paiements effectués</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Revenus Plateforme</CardTitle>
              <TrendingUp className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-primary">{totalCommission.toFixed(2)} €</div>
              <p className="text-xs text-muted-foreground mt-1">Total commissions</p>
            </CardContent>
          </Card>
        </div>

        <Tabs defaultValue="pending" className="space-y-4">
          <TabsList>
            <TabsTrigger value="pending" className="flex items-center gap-2">
              <Clock className="w-4 h-4" />
              En attente ({pendingPayouts.length})
            </TabsTrigger>
            <TabsTrigger value="paid" className="flex items-center gap-2">
              <CheckCircle className="w-4 h-4" />
              Payés ({paidPayouts.length})
            </TabsTrigger>
          </TabsList>

          <TabsContent value="pending" className="space-y-4">
            <Card>
              <CardHeader>
                <div className="flex justify-between items-center">
                  <div>
                    <CardTitle>Reversements en attente</CardTitle>
                    <CardDescription>Paiements à effectuer aux propriétaires</CardDescription>
                  </div>
                  {pendingPayouts.length > 0 && (
                    <Button onClick={handleBatchPayout} className="flex items-center gap-2">
                      <DollarSign className="w-4 h-4" />
                      Payer tout ({totalPending.toFixed(2)} €)
                    </Button>
                  )}
                </div>
              </CardHeader>
              <CardContent>
                {pendingPayouts.length === 0 ? (
                  <div className="text-center py-8 text-muted-foreground">
                    <CheckCircle className="w-12 h-12 mx-auto mb-2 opacity-50" />
                    <p>Aucun reversement en attente</p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {pendingPayouts.map((payout) => (
                      <PayoutCard key={payout.id} payout={payout} showActions />
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="paid" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>Reversements effectués</CardTitle>
                <CardDescription>Historique des paiements aux propriétaires</CardDescription>
              </CardHeader>
              <CardContent>
                {paidPayouts.length === 0 ? (
                  <div className="text-center py-8 text-muted-foreground">
                    <AlertCircle className="w-12 h-12 mx-auto mb-2 opacity-50" />
                    <p>Aucun reversement effectué</p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {paidPayouts.map((payout) => (
                      <PayoutCard key={payout.id} payout={payout} />
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
