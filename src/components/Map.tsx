import { useEffect, useRef, useState } from 'react';
// Type-only import: erased at build time, so the heavy mapbox-gl bundle is NOT pulled
// into this chunk. The runtime module is loaded on demand via dynamic import below.
import type mapboxgl from 'mapbox-gl';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { buildMapPopup } from '@/lib/mapPopup';

// Pictogramme vélo du logo (public/favicon.svg), recadré sur le vélo ; il prend la
// couleur de `.map-pin` (currentColor). Balisage fixe : aucune donnée de fiche ici.
const BIKE_ICON =
  '<svg width="24" height="24" viewBox="56 90 400 400" aria-hidden="true" fill="none" ' +
  'stroke="currentColor" stroke-width="30" stroke-linecap="round" stroke-linejoin="round">' +
  '<circle cx="146" cy="330" r="74"/><circle cx="366" cy="330" r="74"/>' +
  '<path d="M146 330 L232 190 L342 190 M366 330 L268 190 M232 330 L300 200 M196 190 H268"/>' +
  '</svg>';

// Vue d'ouverture : Lyon, centre-ville.
const DEFAULT_CENTER: [number, number] = [4.8357, 45.764];
const DEFAULT_ZOOM = 12;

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
  // Repères par id de fiche, gardés d'un rendu à l'autre, avec le nœud remis à leur bulle.
  const markers = useRef<Record<number, { marker: mapboxgl.Marker; popup: HTMLElement }>>({});
  // Un repère est créé une fois : son clic appelle le dernier `onMarkerClick` reçu.
  const onMarkerClickRef = useRef(onMarkerClick);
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

    map.current = new mapboxgl.Map({
      container: mapContainer.current,
      style: 'mapbox://styles/mapbox/streets-v12',
      center: DEFAULT_CENTER,
      zoom: DEFAULT_ZOOM,
      // Carte à plat : en dézoomant, la projection « globe » de Mapbox v3 montrait la Terre.
      projection: 'mercator',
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

  useEffect(() => {
    onMarkerClickRef.current = onMarkerClick;
  }, [onMarkerClick]);

  // Repères des fiches, mis à jour sur place et jamais recréés pour un simple rendu : un
  // clic sélectionne la fiche (nouveau rendu, nouveau tableau `concierges`), et recréer le
  // repère fermait aussitôt la bulle qu'il venait d'ouvrir.
  useEffect(() => {
    const mapboxgl = mb.current;
    if (!map.current || !isMapReady || !mapboxgl) return;

    const ids = new Set(concierges.map(c => c.id));
    for (const [id, { marker }] of Object.entries(markers.current)) {
      if (!ids.has(Number(id))) {
        marker.remove();
        delete markers.current[Number(id)];
      }
    }

    for (const concierge of concierges) {
      const entry = markers.current[concierge.id];
      if (entry) {
        entry.marker.setLngLat([concierge.lng, concierge.lat]);
        // Contenu remplacé dans le nœud déjà remis à la bulle : `setDOMContent` sur une
        // bulle ouverte y déplacerait le focus à chaque rendu.
        entry.popup.replaceChildren(...buildMapPopup(concierge).childNodes);
      } else {
        // Style et survol : `.map-marker` / `.map-pin` dans index.css (couleurs de la DA).
        const el = document.createElement('div');
        el.className = 'map-marker';
        el.innerHTML = `<span class="map-pin">${BIKE_ICON}</span>`;
        el.addEventListener('click', () => onMarkerClickRef.current?.(concierge.id));
        // Atteignable au clavier et nommé pour les lecteurs d'écran : un <div> cliquable
        // seul n'était ni l'un ni l'autre.
        el.setAttribute('role', 'button');
        el.tabIndex = 0;
        el.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            el.click();
          }
        });

        const popup = buildMapPopup(concierge);
        const marker = new mapboxgl.Marker(el)
          .setLngLat([concierge.lng, concierge.lat])
          .setPopup(new mapboxgl.Popup({ offset: 25 }).setDOMContent(popup))
          .addTo(map.current);
        markers.current[concierge.id] = { marker, popup };
      }
      const el = markers.current[concierge.id].marker.getElement();
      el.setAttribute('aria-label', `${concierge.name} — voir la conciergerie`);
      el.classList.toggle('map-marker--selected', selectedId === concierge.id);
    }

    // La carte s'ouvre sur Lyon : le premier lot de positions ne la recadre pas. Ensuite,
    // recadrer seulement quand l'ensemble change (recherche, filtres) : un clic (sélection)
    // ou un autre tri ne doit pas déplacer la vue.
    const positions = concierges.map(c => `${c.lng},${c.lat}`).sort().join('|');
    if (concierges.length > 0 && positions !== boundsKey.current) {
      const firstLoad = boundsKey.current === '';
      boundsKey.current = positions;
      if (firstLoad) return;
      const bounds = new mapboxgl.LngLatBounds();
      concierges.forEach(c => bounds.extend([c.lng, c.lat]));
      // maxZoom : un site seul ne doit pas s'ouvrir au niveau de la rue.
      map.current.fitBounds(bounds, { padding: 50, maxZoom: 15 });
    }
  }, [concierges, isMapReady, selectedId]);

  // Show / center on the user's location when provided
  useEffect(() => {
    const mapboxgl = mb.current;
    if (!map.current || !isMapReady || !userLocation || !mapboxgl) return;

    userMarker.current?.remove();
    const el = document.createElement('div');
    el.style.width = '18px';
    el.style.height = '18px';
    el.style.borderRadius = '50%';
    // Ocre de façade : distincte des pastilles vertes des conciergeries.
    el.style.background = 'hsl(var(--ocre-facade))';
    el.style.border = '3px solid hsl(var(--craie))';
    el.style.boxShadow = '0 0 0 4px hsl(var(--ocre-facade) / 0.3)';
    userMarker.current = new mapboxgl.Marker(el)
      .setLngLat([userLocation.lng, userLocation.lat])
      .setPopup(new mapboxgl.Popup({ offset: 20 }).setHTML('<strong>Votre position</strong>'))
      .addTo(map.current);
    map.current.flyTo({ center: [userLocation.lng, userLocation.lat], zoom: 13, essential: true });
  }, [userLocation, isMapReady]);

  // Cleanup
  useEffect(() => {
    const siteMarkers = markers.current; // modifié sur place, jamais réaffecté
    return () => {
      Object.values(siteMarkers).forEach(({ marker }) => marker.remove());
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
