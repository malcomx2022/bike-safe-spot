import { useEffect, useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { Navigate } from 'react-router-dom';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Loader2, MapPin, Users, DollarSign, CheckCircle, XCircle, Clock } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/hooks/use-toast';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';

interface PendingConcierge {
  id: string;
  name: string;
  address: string;
  city: string;
  postal_code: string;
  description: string | null;
  capacity: number;
  hourly_rate: number;
  daily_rate: number;
  amenities: string[] | null;
  approval_status: string;
  rejection_reason: string | null;
  created_at: string;
  profiles: {
    full_name: string;
    email: string;
  };
}

export default function AdminConcierges() {
  const { user, userRole, loading: authLoading } = useAuth();
  const { toast } = useToast();
  const [concierges, setConcierges] = useState<PendingConcierge[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedConcierge, setSelectedConcierge] = useState<PendingConcierge | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [processing, setProcessing] = useState(false);

  useEffect(() => {
    if (user && userRole === 'admin') {
      fetchPendingConcierges();
      
      // Subscribe to realtime updates
      const channel = supabase
        .channel('concierge-approvals')
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'concierge_services'
          },
          () => {
            fetchPendingConcierges();
          }
        )
        .subscribe();

      return () => {
        supabase.removeChannel(channel);
      };
    }
  }, [user, userRole]);

  const fetchPendingConcierges = async () => {
    try {
      const { data, error } = await supabase
        .from('concierge_services')
        .select(`
          *,
          profiles!concierge_services_owner_id_fkey (
            full_name,
            email
          )
        `)
        .order('created_at', { ascending: true });

      if (error) throw error;
      setConcierges(data as unknown as PendingConcierge[] || []);
    } catch (error: any) {
      toast({
        variant: "destructive",
        title: "Erreur",
        description: "Impossible de charger les conciergeries",
      });
    } finally {
      setLoading(false);
    }
  };

  const handleApprove = async (conciergeId: string) => {
    setProcessing(true);
    try {
      const { error } = await supabase
        .from('concierge_services')
        .update({
          approval_status: 'approved',
          approved_at: new Date().toISOString(),
          approved_by: user?.id,
          available_capacity: concierges.find(c => c.id === conciergeId)?.capacity || 0,
        })
        .eq('id', conciergeId);

      if (error) throw error;

      toast({
        title: "Conciergerie approuvée",
        description: "La conciergerie est maintenant visible par les cyclistes",
      });

      fetchPendingConcierges();
    } catch (error: any) {
      toast({
        variant: "destructive",
        title: "Erreur",
        description: "Impossible d'approuver la conciergerie",
      });
    } finally {
      setProcessing(false);
    }
  };

  const handleReject = async () => {
    if (!selectedConcierge || !rejectionReason.trim()) {
      toast({
        variant: "destructive",
        title: "Erreur",
        description: "Veuillez indiquer une raison de rejet",
      });
      return;
    }

    setProcessing(true);
    try {
      const { error } = await supabase
        .from('concierge_services')
        .update({
          approval_status: 'rejected',
          rejection_reason: rejectionReason,
          approved_by: user?.id,
        })
        .eq('id', selectedConcierge.id);

      if (error) throw error;

      toast({
        title: "Conciergerie rejetée",
        description: "Le propriétaire sera notifié de la décision",
      });

      setSelectedConcierge(null);
      setRejectionReason('');
      fetchPendingConcierges();
    } catch (error: any) {
      toast({
        variant: "destructive",
        title: "Erreur",
        description: "Impossible de rejeter la conciergerie",
      });
    } finally {
      setProcessing(false);
    }
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'pending':
        return <Badge variant="secondary" className="flex items-center gap-1"><Clock className="w-3 h-3" />En attente</Badge>;
      case 'approved':
        return <Badge variant="default" className="flex items-center gap-1"><CheckCircle className="w-3 h-3" />Approuvée</Badge>;
      case 'rejected':
        return <Badge variant="destructive" className="flex items-center gap-1"><XCircle className="w-3 h-3" />Rejetée</Badge>;
      default:
        return null;
    }
  };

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

  const pendingCount = concierges.filter(c => c.approval_status === 'pending').length;
  const approvedCount = concierges.filter(c => c.approval_status === 'approved').length;
  const rejectedCount = concierges.filter(c => c.approval_status === 'rejected').length;

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="admin" />
      <div className="container mx-auto px-4 py-8">
        <div className="mb-8">
          <h1 className="text-4xl font-bold mb-2">Validation des Conciergeries</h1>
          <p className="text-muted-foreground">Approuvez ou rejetez les nouvelles conciergeries</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8">
          <Card>
            <CardHeader className="pb-3">
              <CardDescription>En attente</CardDescription>
              <CardTitle className="text-3xl">{pendingCount}</CardTitle>
            </CardHeader>
          </Card>
          <Card>
            <CardHeader className="pb-3">
              <CardDescription>Approuvées</CardDescription>
              <CardTitle className="text-3xl">{approvedCount}</CardTitle>
            </CardHeader>
          </Card>
          <Card>
            <CardHeader className="pb-3">
              <CardDescription>Rejetées</CardDescription>
              <CardTitle className="text-3xl">{rejectedCount}</CardTitle>
            </CardHeader>
          </Card>
        </div>

        {concierges.length === 0 ? (
          <Card>
            <CardContent className="flex flex-col items-center justify-center py-12">
              <MapPin className="h-12 w-12 text-muted-foreground mb-4" />
              <h3 className="text-xl font-semibold mb-2">Aucune conciergerie</h3>
              <p className="text-muted-foreground text-center max-w-md">
                Aucune conciergerie à valider pour le moment
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-4">
            {concierges.map((concierge) => (
              <Card key={concierge.id}>
                <CardHeader>
                  <div className="flex justify-between items-start">
                    <div>
                      <CardTitle>{concierge.name}</CardTitle>
                      <CardDescription className="flex items-center gap-1 mt-1">
                        <MapPin className="w-3 h-3" />
                        {concierge.address}, {concierge.city} {concierge.postal_code}
                      </CardDescription>
                      <p className="text-sm text-muted-foreground mt-2">
                        Propriétaire: {concierge.profiles.full_name} ({concierge.profiles.email})
                      </p>
                    </div>
                    {getStatusBadge(concierge.approval_status)}
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  {concierge.description && (
                    <p className="text-sm">{concierge.description}</p>
                  )}
                  
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-3 text-sm">
                    <div className="flex items-center gap-2">
                      <Users className="w-4 h-4 text-muted-foreground" />
                      <span>{concierge.capacity} places</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <DollarSign className="w-4 h-4 text-muted-foreground" />
                      <span>{concierge.hourly_rate}€/h</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <DollarSign className="w-4 h-4 text-muted-foreground" />
                      <span>{concierge.daily_rate}€/jour</span>
                    </div>
                  </div>

                  {concierge.amenities && concierge.amenities.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {concierge.amenities.map((amenity, index) => (
                        <Badge key={index} variant="outline">
                          {amenity}
                        </Badge>
                      ))}
                    </div>
                  )}

                  {concierge.approval_status === 'pending' && (
                    <div className="flex gap-2 pt-2">
                      <Button
                        onClick={() => handleApprove(concierge.id)}
                        disabled={processing}
                        className="flex-1"
                      >
                        {processing ? (
                          <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                        ) : (
                          <CheckCircle className="w-4 h-4 mr-2" />
                        )}
                        Approuver
                      </Button>
                      <Button
                        variant="destructive"
                        onClick={() => setSelectedConcierge(concierge)}
                        disabled={processing}
                        className="flex-1"
                      >
                        <XCircle className="w-4 h-4 mr-2" />
                        Rejeter
                      </Button>
                    </div>
                  )}

                  {concierge.approval_status === 'rejected' && concierge.rejection_reason && (
                    <div className="bg-destructive/10 border border-destructive/20 rounded-md p-3">
                      <p className="text-sm font-medium text-destructive">Raison du rejet:</p>
                      <p className="text-sm text-muted-foreground mt-1">{concierge.rejection_reason}</p>
                    </div>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>

      <Dialog open={!!selectedConcierge} onOpenChange={() => setSelectedConcierge(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rejeter la conciergerie</DialogTitle>
            <DialogDescription>
              Indiquez la raison du rejet. Le propriétaire sera notifié.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label htmlFor="rejection_reason">Raison du rejet *</Label>
              <Textarea
                id="rejection_reason"
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
                placeholder="Ex: Informations incomplètes, adresse incorrecte..."
                rows={4}
                className="mt-2"
              />
            </div>
            <div className="flex gap-2">
              <Button
                variant="destructive"
                onClick={handleReject}
                disabled={!rejectionReason.trim() || processing}
                className="flex-1"
              >
                {processing ? (
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                ) : (
                  <XCircle className="w-4 h-4 mr-2" />
                )}
                Confirmer le rejet
              </Button>
              <Button
                variant="outline"
                onClick={() => setSelectedConcierge(null)}
                disabled={processing}
              >
                Annuler
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
