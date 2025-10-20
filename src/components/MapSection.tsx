import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import Map from "./Map";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useConcierges } from "@/hooks/useConcierges";
import ConciergeDetail from "./ConciergeDetail";
import { MapPin, Shield } from "lucide-react";

interface MapSectionProps {
  userType: 'user' | 'owner' | 'admin';
}

const MapSection = ({ userType }: MapSectionProps) => {
  const { concierges, loading } = useConcierges();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [selectedConcierge, setSelectedConcierge] = useState<string | null>(null);

  const selectedConciergeData = concierges.find(c => c.id === selectedConcierge);

  const mapConcierges = concierges.map(c => ({
    id: parseInt(c.id.substring(0, 8), 16),
    name: c.name,
    address: c.address,
    lat: c.latitude,
    lng: c.longitude,
    price: c.hourly_rate,
    availableSpots: c.capacity,
  }));

  if (loading) {
    return (
      <section className="py-12 bg-gradient-to-b from-background to-secondary/20">
        <div className="container mx-auto px-4">
          <div className="flex items-center justify-center py-20">
            <div className="w-16 h-16 border-4 border-primary border-t-transparent rounded-full animate-spin"></div>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="py-12 bg-gradient-to-b from-background to-secondary/20">
      <div className="container mx-auto px-4">
        <div className="mb-8">
          <h2 className="text-3xl font-bold mb-2">
            {userType === 'user' ? 'Conciergeries disponibles' : 
             userType === 'owner' ? 'Gérer mes conciergeries' : 
             'Vue d\'ensemble'}
          </h2>
          <p className="text-muted-foreground">
            {userType === 'user' ? 'Trouvez l\'emplacement parfait pour votre vélo' :
             userType === 'owner' ? 'Optimisez vos espaces' :
             'Administration du réseau'}
          </p>
        </div>

        <div className="space-y-6">
          <Map 
            concierges={mapConcierges}
            onMarkerClick={(id) => {
              const concierge = concierges.find(
                c => parseInt(c.id.substring(0, 8), 16) === id
              );
              if (concierge) setSelectedConcierge(concierge.id);
            }}
            selectedId={selectedConcierge ? parseInt(selectedConcierge.substring(0, 8), 16) : null}
          />

          <div className="space-y-4">
            <h3 className="text-lg font-semibold">
              {concierges.length} conciergerie{concierges.length > 1 ? 's' : ''} disponible{concierges.length > 1 ? 's' : ''}
            </h3>
            {concierges.map((concierge) => (
              <Card 
                key={concierge.id} 
                className={`cursor-pointer transition-all hover:shadow-lg ${
                  selectedConcierge === concierge.id ? 'ring-2 ring-primary' : ''
                }`}
                onClick={() => setSelectedConcierge(concierge.id)}
              >
                <CardContent className="p-6">
                  <div className="flex justify-between items-start mb-4">
                    <div>
                      <h4 className="text-xl font-bold mb-2">{concierge.name}</h4>
                      <Badge variant="outline" className="bg-bike-blue/10 text-bike-blue border-bike-blue/20">
                        {concierge.city}
                      </Badge>
                    </div>
                    <div className="text-right">
                      <p className="text-2xl font-bold text-bike-green">{concierge.hourly_rate}€/h</p>
                      <p className="text-sm text-muted-foreground">{concierge.daily_rate}€/jour</p>
                    </div>
                  </div>

                  <div className="space-y-3 text-sm">
                    <div className="flex items-center text-muted-foreground">
                      <MapPin className="h-4 w-4 mr-2 text-bike-blue" />
                      {concierge.address}
                    </div>
                    
                    <div className="flex items-center text-muted-foreground">
                      <Shield className="h-4 w-4 mr-2 text-bike-orange" />
                      <span>Capacité: {concierge.capacity} vélos</span>
                    </div>

                    {concierge.amenities && concierge.amenities.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-2">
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
                  </div>

                  {userType === 'user' && (
                    <Button 
                      className="w-full mt-4" 
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!user) {
                          navigate('/auth');
                        } else {
                          setSelectedConcierge(concierge.id);
                        }
                      }}
                    >
                      Réserver
                    </Button>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        </div>

        {selectedConciergeData && userType === 'user' && (
          <ConciergeDetail
            concierge={selectedConciergeData}
            onClose={() => setSelectedConcierge(null)}
          />
        )}
      </div>
    </section>
  );
};

export default MapSection;
