import { useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import Map from "@/components/Map";
import { 
  MapPinIcon, 
  ClockIcon, 
  CurrencyEuroIcon,
  ShieldCheckIcon,
  StarIcon,
  FunnelIcon
} from "@heroicons/react/24/outline";

interface MapSectionProps {
  userType: 'user' | 'owner' | 'admin';
}

// Mock data pour les conciergeries (avec coordonnées GPS de Paris)
const mockConcierges = [
  {
    id: 1,
    name: "Café Central",
    address: "15 rue de la République, 75001 Paris",
    distance: "150m",
    price: 2.5,
    rating: 4.8,
    reviewCount: 142,
    availableSpots: 8,
    totalSpots: 12,
    security: "Caméras + Cadenas",
    openHours: "6h - 22h",
    type: "café",
    lat: 48.8606,
    lng: 2.3376
  },
  {
    id: 2,
    name: "Pharmacie des Halles",
    address: "32 avenue du Général de Gaulle, 75001 Paris",
    distance: "300m",
    price: 3.0,
    rating: 4.9,
    reviewCount: 89,
    availableSpots: 5,
    totalSpots: 8,
    security: "Espace fermé + Surveillance",
    openHours: "8h - 20h",
    type: "pharmacie",
    lat: 48.8629,
    lng: 2.3457
  },
  {
    id: 3,
    name: "Boulangerie Martin",
    address: "8 place du Marché, 75001 Paris",
    distance: "450m",
    price: 2.0,
    rating: 4.6,
    reviewCount: 203,
    availableSpots: 12,
    totalSpots: 15,
    security: "Zone surveillée",
    openHours: "6h30 - 19h30",
    type: "boulangerie",
    lat: 48.8584,
    lng: 2.3488
  }
];

const MapSection = ({ userType }: MapSectionProps) => {
  const [selectedConcierge, setSelectedConcierge] = useState<number | null>(null);
  const [filters, setFilters] = useState({
    maxPrice: 5,
    minRating: 4,
    maxDistance: 1000
  });

  const getTypeColor = (type: string) => {
    const colors = {
      café: "bg-amber-100 text-amber-800",
      pharmacie: "bg-green-100 text-green-800",
      boulangerie: "bg-orange-100 text-orange-800"
    };
    return colors[type as keyof typeof colors] || "bg-gray-100 text-gray-800";
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
      <div className="mb-8">
        <h2 className="text-3xl font-bold text-foreground mb-4">
          {userType === 'user' ? 'Conciergeries à proximité' : 
           userType === 'owner' ? 'Gérer mes espaces' : 
           'Vue d\'ensemble du réseau'}
        </h2>
        <p className="text-lg text-muted-foreground">
          {userType === 'user' ? 'Trouvez l\'espace parfait pour sécuriser votre vélo' :
           userType === 'owner' ? 'Optimisez vos espaces et maximisez vos revenus' :
           'Surveillez les performances de votre réseau'}
        </p>
      </div>

      <div className="grid lg:grid-cols-3 gap-8">
        {/* Filters Sidebar */}
        <div className="lg:col-span-1">
          <Card className="p-6 sticky top-4">
            <div className="flex items-center space-x-2 mb-6">
              <FunnelIcon className="w-5 h-5 text-muted-foreground" />
              <h3 className="text-lg font-semibold">Filtres</h3>
            </div>
            
            <div className="space-y-6">
              <div>
                <label className="text-sm font-medium text-foreground mb-2 block">
                  Prix maximum (€/heure)
                </label>
                <div className="flex items-center space-x-4">
                  <input 
                    type="range" 
                    min="1" 
                    max="10" 
                    value={filters.maxPrice}
                    onChange={(e) => setFilters({...filters, maxPrice: Number(e.target.value)})}
                    className="flex-1"
                  />
                  <span className="text-sm font-medium w-8">{filters.maxPrice}€</span>
                </div>
              </div>

              <div>
                <label className="text-sm font-medium text-foreground mb-2 block">
                  Note minimum
                </label>
                <div className="flex items-center space-x-4">
                  <input 
                    type="range" 
                    min="1" 
                    max="5" 
                    step="0.1"
                    value={filters.minRating}
                    onChange={(e) => setFilters({...filters, minRating: Number(e.target.value)})}
                    className="flex-1"
                  />
                  <span className="text-sm font-medium w-8">{filters.minRating}</span>
                </div>
              </div>

              <div>
                <label className="text-sm font-medium text-foreground mb-2 block">
                  Distance max (m)
                </label>
                <div className="flex items-center space-x-4">
                  <input 
                    type="range" 
                    min="100" 
                    max="2000" 
                    step="100"
                    value={filters.maxDistance}
                    onChange={(e) => setFilters({...filters, maxDistance: Number(e.target.value)})}
                    className="flex-1"
                  />
                  <span className="text-sm font-medium w-12">{filters.maxDistance}m</span>
                </div>
              </div>

              <Button className="w-full" variant="outline">
                Appliquer les filtres
              </Button>
            </div>
          </Card>
        </div>

        {/* Map and Results */}
        <div className="lg:col-span-2 space-y-6">
          {/* Interactive Map */}
          <Map 
            concierges={mockConcierges}
            onMarkerClick={setSelectedConcierge}
            selectedId={selectedConcierge}
          />

          {/* Results List */}
          <div className="space-y-4">
            {mockConcierges.map((concierge) => (
              <Card 
                key={concierge.id}
                className={`p-6 cursor-pointer transition-all duration-200 hover:shadow-lg ${
                  selectedConcierge === concierge.id ? 'ring-2 ring-bike-green shadow-lg' : ''
                }`}
                onClick={() => setSelectedConcierge(concierge.id)}
              >
                <div className="flex justify-between items-start mb-4">
                  <div>
                    <div className="flex items-center space-x-3 mb-2">
                      <h3 className="text-lg font-semibold text-foreground">
                        {concierge.name}
                      </h3>
                      <Badge className={getTypeColor(concierge.type)}>
                        {concierge.type}
                      </Badge>
                    </div>
                    <p className="text-sm text-muted-foreground flex items-center">
                      <MapPinIcon className="w-4 h-4 mr-1" />
                      {concierge.address} • {concierge.distance}
                    </p>
                  </div>
                  <div className="text-right">
                    <div className="text-2xl font-bold text-bike-green">
                      {concierge.price}€
                    </div>
                    <div className="text-xs text-muted-foreground">par heure</div>
                  </div>
                </div>

                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4">
                  <div className="flex items-center space-x-2">
                    <StarIcon className="w-4 h-4 text-yellow-500 fill-current" />
                    <span className="text-sm font-medium">
                      {concierge.rating} ({concierge.reviewCount})
                    </span>
                  </div>
                  <div className="flex items-center space-x-2 text-sm">
                    <div className="w-2 h-2 bg-green-500 rounded-full"></div>
                    <span>{concierge.availableSpots}/{concierge.totalSpots} places</span>
                  </div>
                  <div className="flex items-center space-x-2 text-sm">
                    <ClockIcon className="w-4 h-4 text-muted-foreground" />
                    <span>{concierge.openHours}</span>
                  </div>
                  <div className="flex items-center space-x-2 text-sm">
                    <ShieldCheckIcon className="w-4 h-4 text-bike-green" />
                    <span>{concierge.security}</span>
                  </div>
                </div>

                <div className="flex space-x-3">
                  <Button variant="default" size="sm" className="flex-1">
                    {userType === 'user' ? 'Réserver' : 
                     userType === 'owner' ? 'Modifier' : 
                     'Détails'}
                  </Button>
                  <Button variant="outline" size="sm">
                    Plus d'infos
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

export default MapSection;