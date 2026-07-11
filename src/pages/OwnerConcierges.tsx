import { useEffect, useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { useApprovalStream } from '@/hooks/useApprovalStream';
import { useConcierges } from '@/hooks/useConcierges';
import { Navigate, useNavigate } from 'react-router-dom';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Loader2, Plus, MapPin, Users, DollarSign, Edit, Eye, Power } from 'lucide-react';
import { api, assetUrl } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';

interface OwnerConcierge {
  id: string;
  name: string;
  address: string;
  city: string;
  capacity: number;
  hourly_rate: number;
  daily_rate: number;
  is_active: boolean;
  images: string[] | null;
  amenities: string[] | null;
}

export default function OwnerConcierges() {
  const { user, userRole, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [concierges, setConcierges] = useState<OwnerConcierge[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (user && userRole === 'owner') {
      fetchOwnerConcierges();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, userRole]);

  // Live-update the status badges when an admin approves/rejects one of my concierges.
  useApprovalStream(() => {
    fetchOwnerConcierges();
  }, Boolean(user) && userRole === 'owner');

  const fetchOwnerConcierges = async () => {
    try {
      const data = await api.listMyConcierges();
      setConcierges(data || []);
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Erreur",
        description: "Impossible de charger vos conciergeries",
      });
    } finally {
      setLoading(false);
    }
  };

  const toggleActiveStatus = async (conciergeId: string, currentStatus: boolean) => {
    try {
      await api.updateConcierge(conciergeId, { is_active: !currentStatus });

      toast({
        title: "Succès",
        description: `Conciergerie ${!currentStatus ? 'activée' : 'désactivée'}`,
      });

      fetchOwnerConcierges();
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Erreur",
        description: "Impossible de modifier le statut",
      });
    }
  };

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

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="owner" />
      <div className="container mx-auto px-4 py-8">
        <div className="flex justify-between items-center mb-8">
          <div>
            <h1 className="text-4xl font-bold mb-2">Mes Conciergeries</h1>
            <p className="text-muted-foreground">Gérez vos espaces de stationnement vélo</p>
          </div>
          <Button 
            onClick={() => navigate('/owner/concierge/new')}
            className="flex items-center gap-2"
          >
            <Plus className="w-4 h-4" />
            Nouvelle Conciergerie
          </Button>
        </div>

        {concierges.length === 0 ? (
          <Card>
            <CardContent className="flex flex-col items-center justify-center py-12">
              <MapPin className="h-12 w-12 text-muted-foreground mb-4" />
              <h3 className="text-xl font-semibold mb-2">Aucune conciergerie</h3>
              <p className="text-muted-foreground mb-6 text-center max-w-md">
                Créez votre première conciergerie pour commencer à accueillir des cyclistes
              </p>
              <Button onClick={() => navigate('/owner/concierge/new')}>
                <Plus className="w-4 h-4 mr-2" />
                Créer ma première conciergerie
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {concierges.map((concierge) => (
              <Card key={concierge.id} className="overflow-hidden hover:shadow-lg transition-shadow">
                <div className="relative h-48 bg-gradient-to-br from-bike-green/20 to-bike-blue/20">
                  {concierge.images && concierge.images.length > 0 ? (
                    <img
                      src={assetUrl(concierge.images[0])}
                      alt={concierge.name}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="flex items-center justify-center h-full">
                      <MapPin className="w-16 h-16 text-muted-foreground/50" />
                    </div>
                  )}
                  <div className="absolute top-3 right-3">
                    <Badge variant={concierge.is_active ? "default" : "secondary"}>
                      {concierge.is_active ? "Active" : "Inactive"}
                    </Badge>
                  </div>
                </div>
                <CardHeader>
                  <CardTitle className="line-clamp-1">{concierge.name}</CardTitle>
                  <CardDescription className="flex items-center gap-1">
                    <MapPin className="w-3 h-3" />
                    {concierge.address}, {concierge.city}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid grid-cols-2 gap-3 text-sm">
                    <div className="flex items-center gap-2">
                      <Users className="w-4 h-4 text-muted-foreground" />
                      <span>{concierge.capacity} places</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <DollarSign className="w-4 h-4 text-muted-foreground" />
                      <span>{concierge.hourly_rate}€/h</span>
                    </div>
                  </div>

                  {concierge.amenities && concierge.amenities.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {concierge.amenities.slice(0, 3).map((amenity, index) => (
                        <Badge key={index} variant="outline" className="text-xs">
                          {amenity}
                        </Badge>
                      ))}
                      {concierge.amenities.length > 3 && (
                        <Badge variant="outline" className="text-xs">
                          +{concierge.amenities.length - 3}
                        </Badge>
                      )}
                    </div>
                  )}

                  <div className="flex gap-2 pt-2">
                    <Button
                      variant="outline"
                      size="sm"
                      className="flex-1"
                      onClick={() => navigate(`/owner/concierge/${concierge.id}`)}
                    >
                      <Eye className="w-3 h-3 mr-1" />
                      Voir
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="flex-1"
                      onClick={() => navigate(`/owner/concierge/${concierge.id}/edit`)}
                    >
                      <Edit className="w-3 h-3 mr-1" />
                      Modifier
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => toggleActiveStatus(concierge.id, concierge.is_active)}
                    >
                      <Power className="w-3 h-3" />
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
