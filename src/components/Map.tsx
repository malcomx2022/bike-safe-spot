import { useEffect, useRef, useState } from 'react';
// Type-only import: erased at build time, so the heavy mapbox-gl bundle is NOT pulled
// into this chunk. The runtime module is loaded on demand via dynamic import below.
import type mapboxgl from 'mapbox-gl';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { buildMapPopup } from '@/lib/mapPopup';

interface MapProps {
  concierges: Array<{
    id: number;
    name: string;
    address: string;
    lat: number;
    lng: number;
    price: number;
    capacity: number;
    /** Places libres sur le créneau choisi ; `null` : aucun créneau ou décompte inconnu. */
    available?: number | null;
  }>;
  onMarkerClick?: (id: number) => void;
  selectedId?: number | null;
  userLocation?: { lat: number; lng: number } | null;
}

const Map = ({ concierges, onMarkerClick, selectedId, userLocation }: MapProps) => {
  const mapContainer = useRef<HTMLDivElement>(null);
  const map = useRef<mapboxgl.Map | null>(null);
  const markers = useRef<mapboxgl.Marker[]>([]);
  const userMarker = useRef<mapboxgl.Marker | null>(null);
  // Positions du dernier recadrage (voir l'effet des marqueurs).
  const boundsKey = useRef('');
  // Runtime mapbox-gl module, populated by the dynamic import in initializeMap.
  const mb = useRef<typeof mapboxgl | null>(null);
  // Token from the environment (VITE_MAPBOX_TOKEN); falls back to a manual input.
  const [mapboxToken, setMapboxToken] = useState<string>(
    (import.meta.env.VITE_MAPBOX_TOKEN as string | undefined) ?? '',
  );
  const [isMapReady, setIsMapReady] = useState(false);

  const initializeMap = async (token: string) => {
    if (!mapContainer.current || map.current) return;

    // Load mapbox-gl (JS + CSS) on demand so it stays out of the initial bundle.
    const mapboxgl = (await import('mapbox-gl')).default;
    await import('mapbox-gl/dist/mapbox-gl.css');
    mb.current = mapboxgl;

    // Guard against a concurrent init that already created the map while we awaited.
    if (!mapContainer.current || map.current) return;

    mapboxgl.accessToken = token;

    // Centre par défaut : Paris
    const defaultCenter: [number, number] = [2.3522, 48.8566];

    map.current = new mapboxgl.Map({
      container: mapContainer.current,
      style: 'mapbox://styles/mapbox/streets-v12',
      center: defaultCenter,
      zoom: 13,
    });

    map.current.addControl(new mapboxgl.NavigationControl(), 'top-right');

    map.current.on('load', () => {
      setIsMapReady(true);
    });
  };

  // Initialize map when token is provided
  useEffect(() => {
    if (mapboxToken && !map.current) {
      void initializeMap(mapboxToken);
    }
  }, [mapboxToken]);

  // Update markers when concierges change
  useEffect(() => {
    const mapboxgl = mb.current;
    if (!map.current || !isMapReady || !mapboxgl) return;

    // Clear existing markers
    markers.current.forEach(marker => marker.remove());
    markers.current = [];

    // Add new markers
    concierges.forEach(concierge => {
      const el = document.createElement('div');
      el.className = 'map-marker';
      el.style.width = '40px';
      el.style.height = '40px';
      el.style.cursor = 'pointer';
      
      const isSelected = selectedId === concierge.id;
      
      el.innerHTML = `
        <div style="
          width: 100%;
          height: 100%;
          background: ${isSelected ? 'hsl(142, 71%, 45%)' : 'hsl(221, 83%, 53%)'};
          border: 3px solid white;
          border-radius: 50%;
          display: flex;
          align-items: center;
          justify-content: center;
          box-shadow: 0 2px 8px rgba(0,0,0,0.3);
          transition: all 0.3s ease;
        ">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="white">
            <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/>
          </svg>
        </div>
      `;

      // Le survol agrandit la pastille intérieure, jamais `el` : Mapbox place le repère par
      // `el.style.transform` (translate). L'écraser envoyait le repère dans le coin de la
      // carte, sous le pointeur plus rien à cliquer.
      const pin = el.firstElementChild as HTMLElement;
      el.addEventListener('mouseenter', () => {
        pin.style.transform = 'scale(1.2)';
      });

      el.addEventListener('mouseleave', () => {
        pin.style.transform = '';
      });

      const marker = new mapboxgl.Marker(el)
        .setLngLat([concierge.lng, concierge.lat])
        .setPopup(new mapboxgl.Popup({ offset: 25 }).setDOMContent(buildMapPopup(concierge)))
        .addTo(map.current);

      el.addEventListener('click', () => {
        if (onMarkerClick) {
          onMarkerClick(concierge.id);
        }
      });
      // Atteignable au clavier et nommé pour les lecteurs d'écran : un <div> cliquable
      // seul n'était ni l'un ni l'autre.
      el.setAttribute('role', 'button');
      el.tabIndex = 0;
      el.setAttribute('aria-label', `${concierge.name} — voir la conciergerie`);
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          el.click();
        }
      });

      markers.current.push(marker);
    });

    // Recadrer seulement quand l'ensemble des positions change : un clic (sélection) ou un
    // autre tri ne doit pas ramener la carte à la vue d'ensemble.
    const positions = concierges.map(c => `${c.lng},${c.lat}`).sort().join('|');
    if (concierges.length > 0 && positions !== boundsKey.current) {
      boundsKey.current = positions;
      const bounds = new mapboxgl.LngLatBounds();
      concierges.forEach(c => bounds.extend([c.lng, c.lat]));
      // maxZoom : un site seul ne doit pas s'ouvrir au niveau de la rue.
      map.current.fitBounds(bounds, { padding: 50, maxZoom: 15 });
    }
  }, [concierges, isMapReady, selectedId, onMarkerClick]);

  // Show / center on the user's location when provided
  useEffect(() => {
    const mapboxgl = mb.current;
    if (!map.current || !isMapReady || !userLocation || !mapboxgl) return;

    userMarker.current?.remove();
    const el = document.createElement('div');
    el.style.width = '18px';
    el.style.height = '18px';
    el.style.borderRadius = '50%';
    el.style.background = 'hsl(24, 95%, 53%)';
    el.style.border = '3px solid white';
    el.style.boxShadow = '0 0 0 4px hsla(24, 95%, 53%, 0.3)';
    userMarker.current = new mapboxgl.Marker(el)
      .setLngLat([userLocation.lng, userLocation.lat])
      .setPopup(new mapboxgl.Popup({ offset: 20 }).setHTML('<strong>Votre position</strong>'))
      .addTo(map.current);
    map.current.flyTo({ center: [userLocation.lng, userLocation.lat], zoom: 13, essential: true });
  }, [userLocation, isMapReady]);

  // Cleanup
  useEffect(() => {
    return () => {
      markers.current.forEach(marker => marker.remove());
      userMarker.current?.remove();
      map.current?.remove();
    };
  }, []);

  if (!mapboxToken) {
    return (
      <div className="h-80 bg-gradient-to-br from-bike-green/10 to-bike-blue/10 flex items-center justify-center rounded-lg p-8">
        <div className="text-center max-w-md">
          <h3 className="text-xl font-semibold text-foreground mb-4">
            Configuration Mapbox requise
          </h3>
          <p className="text-muted-foreground mb-4">
            Pour afficher la carte interactive, veuillez entrer votre clé API Mapbox publique.
          </p>
          <p className="text-sm text-muted-foreground mb-4">
            Obtenez votre clé sur{' '}
            <a 
              href="https://account.mapbox.com/access-tokens/" 
              target="_blank" 
              rel="noopener noreferrer"
              className="text-bike-blue hover:underline"
            >
              mapbox.com
            </a>
          </p>
          <div className="flex gap-2">
            <Input
              type="text"
              aria-label="Jeton d'accès Mapbox"
              placeholder="pk.eyJ1IjoiZXhhbXBsZS..."
              value={mapboxToken}
              onChange={(e) => setMapboxToken(e.target.value)}
              className="flex-1"
            />
            <Button
              onClick={() => {
                if (mapboxToken) {
                  void initializeMap(mapboxToken);
                }
              }}
            >
              Valider
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="relative w-full h-80">
      {/* Hauteur explicite : mapbox-gl.css (chargé après Tailwind) impose
          `.mapboxgl-map { position: relative }`, qui annulait `absolute inset-0`
          et laissait la carte à 0 px de haut. */}
      <div ref={mapContainer} className="h-full w-full rounded-lg shadow-lg" />
    </div>
  );
};

export default Map;
