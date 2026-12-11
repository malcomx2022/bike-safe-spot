import { formatMoney } from "@/lib/money";
import { useEffect, useMemo, useState, lazy, Suspense } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
// Lazy-loaded: Mapbox GL is the heaviest dependency, kept out of the initial bundle.
const Map = lazy(() => import("./Map"));
import { Card, CardContent } from "@/components/ui/card";
import { Badge, badgeVariants } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useConcierges } from "@/hooks/useConcierges";
import { useAvailabilities, type AvailabilityWindow } from "@/hooks/useAvailabilities";
import { assetUrl } from "@/lib/api";
import { useGeocode, geocodingEnabled } from "@/hooks/useGeocode";
import { formatDistance, type LatLng } from "@/lib/geo";
import { filterAndSortConcierges, paginate, type DiscoverySort } from "@/lib/discovery";
import RatingDisplay from "./RatingDisplay";
import HostStatusBadge from "@/components/HostStatusBadge";
import ConciergeDetail from "./ConciergeDetail";
import { MapPin, Shield, Navigation as NavIcon, SlidersHorizontal, Search, CalendarClock, X } from "lucide-react";

// Section de découverte publique : elle n'est montée que pour les cyclistes et
// les visiteurs (owners et admins sont redirigés vers leur espace).
const MapSection = () => {
  const { concierges, loading, error: conciergesError, refetch: refetchConcierges } = useConcierges();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [selectedConcierge, setSelectedConcierge] = useState<string | null>(null);

  // Discovery controls
  const [search, setSearch] = useState("");
  const [maxPrice, setMaxPrice] = useState<string>("");
  const [minCapacity, setMinCapacity] = useState<string>("");
  const [selectedAmenities, setSelectedAmenities] = useState<string[]>([]);
  const [sort, setSort] = useState<DiscoverySort>('relevance');
  const [userLocation, setUserLocation] = useState<LatLng | null>(null);
  const [geoError, setGeoError] = useState<string>("");
  // Adresse choisie dans les suggestions : elle devient le point de référence des
  // distances, pas un filtre texte (une adresse complète n'apparaît dans aucune fiche).
  const [searchPlace, setSearchPlace] = useState<string | null>(null);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [showFilters, setShowFilters] = useState(false);

  // Real-time availability filter: a booking window + a toggle to hide full spots.
  const [availStart, setAvailStart] = useState<string>("");
  const [availEnd, setAvailEnd] = useState<string>("");
  const [availableOnly, setAvailableOnly] = useState(false);

  const availWindow = useMemo<AvailabilityWindow | null>(() => {
    if (!availStart || !availEnd) return null;
    const start = new Date(availStart);
    const end = new Date(availEnd);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) return null;
    return { start: start.toISOString(), end: end.toISOString() };
  }, [availStart, availEnd]);

  const { results: addressSuggestions, failed: geocodeFailed } = useGeocode(search);

  const amenityOptions = useMemo(
    () => Array.from(new Set(concierges.flatMap((c) => c.amenities || []))).sort(),
    [concierges],
  );

  const toggleAmenity = (a: string) =>
    setSelectedAmenities((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));

  const locateMe = () => {
    setGeoError("");
    if (!navigator.geolocation) {
      setGeoError("La géolocalisation n'est pas disponible.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setSearchPlace(null);
        setSort("distance");
      },
      () => setGeoError("Autorisation de géolocalisation refusée."),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  // Filter + sort, computing distance when a reference point is known.
  const baseResults = useMemo(
    () =>
      filterAndSortConcierges(concierges, {
        search,
        maxPrice: maxPrice ? Number(maxPrice) : undefined,
        minCapacity: minCapacity ? Number(minCapacity) : undefined,
        amenities: selectedAmenities,
        sort,
        userLocation,
      }),
    [concierges, search, maxPrice, minCapacity, selectedAmenities, sort, userLocation],
  );

  // Live availability for the current candidates over the chosen window (SSE-backed).
  const baseIds = useMemo(() => baseResults.map((r) => r.c.id), [baseResults]);
  const { counts: availability, loading: availLoading } = useAvailabilities(
    availWindow ? baseIds : [],
    availWindow,
  );

  // Apply the "available only" toggle once counts are known.
  const results = useMemo(() => {
    if (!availWindow || !availableOnly || !availability) return baseResults;
    // Un décompte inconnu (requête en échec) ne fait pas disparaître la
    // conciergerie : le filtre n'écarte que ce qui est *su* complet.
    return baseResults.filter((r) => {
      const count = availability[r.c.id];
      return count === undefined || count === null || count > 0;
    });
  }, [baseResults, availWindow, availableOnly, availability]);

  // Render the list one page at a time. Filtering, sorting and the map still work
  // on the whole set — only the DOM is capped, which is what made the page unusable
  // with a few hundred listings.
  // ponytail: client-side paging; move the query itself to limit/offset if the
  // catalogue ever outgrows a single fetch.
  const [page, setPage] = useState(1);
  useEffect(() => {
    setPage(1);
  }, [search, maxPrice, minCapacity, selectedAmenities, sort, userLocation, availableOnly, availStart, availEnd]);
  const { items: pageResults, page: currentPage, pageCount } = paginate(results, page);

  const selectedConciergeData = concierges.find((c) => c.id === selectedConcierge);

  // Une fiche sans coordonnées reste dans la liste mais pas sur la carte : Mapbox lirait
  // `null` comme 0 et la poserait au large de l'Afrique (0° N, 0° E).
  const mapConcierges = results.flatMap(({ c }) =>
    c.latitude == null || c.longitude == null
      ? []
      : [
          {
            id: parseInt(c.id.substring(0, 8), 16),
            name: c.name,
            address: c.address,
            lat: c.latitude,
            lng: c.longitude,
            price: c.hourly_rate,
            capacity: c.capacity,
            available: availWindow && availability ? (availability[c.id] ?? null) : null,
          },
        ],
  );

  /** Une suggestion choisie : classement par distance depuis cette adresse, liste fermée. */
  const pickPlace = (place: { name: string; lat: number; lng: number }) => {
    setUserLocation({ lat: place.lat, lng: place.lng });
    setSearchPlace(place.name);
    setSort("distance");
    setSearch("");
    setSuggestionsOpen(false);
  };

  const clearPlace = () => {
    setSearchPlace(null);
    setUserLocation(null);
    setSort((s) => (s === "distance" ? "relevance" : s));
  };

  const resetFilters = () => {
    setSearch("");
    clearPlace();
    setMaxPrice("");
    setMinCapacity("");
    setSelectedAmenities([]);
    setSort("relevance");
    setAvailStart("");
    setAvailEnd("");
    setAvailableOnly(false);
  };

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
          <h2 className="text-3xl font-bold mb-2">Conciergeries disponibles</h2>
          <p className="text-muted-foreground">
            Trouvez l'emplacement parfait pour votre vélo
          </p>
        </div>

        {/* Discovery controls */}
        <div className="mb-6 space-y-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                aria-label="Rechercher"
                placeholder="Rechercher une ville, une adresse, un nom…"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setSuggestionsOpen(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setSuggestionsOpen(false);
                }}
                className="pl-9"
                aria-expanded={suggestionsOpen && addressSuggestions.length > 0}
                aria-controls="address-suggestions"
              />
              {geocodingEnabled() && geocodeFailed && (
                <p className="px-3 py-2 text-xs text-muted-foreground">
                  La recherche d'adresse est momentanément indisponible.
                </p>
              )}
              {geocodingEnabled() && suggestionsOpen && addressSuggestions.length > 0 && (
                <div
                  id="address-suggestions"
                  role="listbox"
                  aria-label="Adresses suggérées"
                  className="absolute z-20 mt-1 w-full rounded-md border bg-popover shadow-md"
                >
                  {addressSuggestions.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      role="option"
                      aria-selected={false}
                      className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-accent"
                      onClick={() => pickPlace(s)}
                    >
                      <MapPin className="w-4 h-4 text-bike-blue" />
                      {s.name}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <Select value={sort} onValueChange={(v) => setSort(v as typeof sort)}>
              <SelectTrigger className="sm:w-56" aria-label="Trier">
                <SelectValue placeholder="Trier" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="relevance">Pertinence</SelectItem>
                <SelectItem value="price_asc">Prix croissant</SelectItem>
                <SelectItem value="price_desc">Prix décroissant</SelectItem>
                <SelectItem value="rating">Mieux notés</SelectItem>
                <SelectItem value="distance" disabled={!userLocation}>
                  Distance
                </SelectItem>
              </SelectContent>
            </Select>

            <Button variant="outline" onClick={locateMe} className="whitespace-nowrap">
              <NavIcon className="w-4 h-4 mr-2" /> Autour de moi
            </Button>
            <Button variant="ghost" onClick={() => setShowFilters((v) => !v)} className="whitespace-nowrap">
              <SlidersHorizontal className="w-4 h-4 mr-2" /> Filtres
            </Button>
          </div>

          {searchPlace && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <MapPin className="w-4 h-4 text-bike-blue" />
              <span>
                Autour de : <strong>{searchPlace}</strong>
              </span>
              <Button variant="ghost" size="sm" onClick={clearPlace} aria-label="Effacer l'adresse de référence">
                <X className="w-4 h-4" />
              </Button>
            </div>
          )}
          {geoError && <p className="text-sm text-destructive">{geoError}</p>}

          {showFilters && (
            <Card>
              <CardContent className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div className="space-y-1">
                  <Label htmlFor="max-price">Prix horaire max (€)</Label>
                  <Input
                    id="max-price"
                    type="number"
                    min="0"
                    step="0.5"
                    value={maxPrice}
                    onChange={(e) => setMaxPrice(e.target.value)}
                    placeholder="Ex: 3"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="min-capacity">Capacité min (vélos)</Label>
                  <Input
                    id="min-capacity"
                    type="number"
                    min="1"
                    value={minCapacity}
                    onChange={(e) => setMinCapacity(e.target.value)}
                    placeholder="Ex: 2"
                  />
                </div>
                <div className="space-y-1 flex items-end">
                  <Button variant="outline" onClick={resetFilters} className="w-full">
                    Réinitialiser
                  </Button>
                </div>
                {amenityOptions.length > 0 && (
                  <div className="space-y-2 sm:col-span-2 lg:col-span-3">
                    <Label id="amenity-filter-label">Équipements</Label>
                    <div className="flex flex-wrap gap-2" role="group" aria-labelledby="amenity-filter-label">
                      {amenityOptions.map((a) => (
                        // Un vrai bouton : atteignable au clavier, état annoncé (aria-pressed).
                        <button
                          key={a}
                          type="button"
                          aria-pressed={selectedAmenities.includes(a)}
                          className={cn(
                            badgeVariants({ variant: selectedAmenities.includes(a) ? "default" : "outline" }),
                            "cursor-pointer",
                          )}
                          onClick={() => toggleAmenity(a)}
                        >
                          {a}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Disponibilité temps réel */}
                <div className="space-y-3 sm:col-span-2 lg:col-span-3 border-t pt-4">
                  <div className="flex items-center gap-2">
                    <CalendarClock className="h-4 w-4 text-bike-blue" />
                    <Label className="font-medium">Disponibilité sur un créneau</Label>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="space-y-1">
                      <Label htmlFor="avail-start">Début</Label>
                      <Input
                        id="avail-start"
                        type="datetime-local"
                        value={availStart}
                        onChange={(e) => setAvailStart(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="avail-end">Fin</Label>
                      <Input
                        id="avail-end"
                        type="datetime-local"
                        value={availEnd}
                        min={availStart || undefined}
                        onChange={(e) => setAvailEnd(e.target.value)}
                      />
                    </div>
                    <div className="flex items-end">
                      <div className="flex items-center gap-2">
                        <Switch
                          id="available-only"
                          checked={availableOnly}
                          onCheckedChange={setAvailableOnly}
                          disabled={!availWindow}
                        />
                        <Label htmlFor="available-only" className="cursor-pointer">
                          Uniquement disponibles
                        </Label>
                      </div>
                    </div>
                  </div>
                  {availStart && availEnd && !availWindow && (
                    <p className="text-xs text-destructive">La fin doit être postérieure au début.</p>
                  )}
                  {availWindow && (
                    <p className="text-xs text-muted-foreground">
                      {availLoading
                        ? 'Vérification des disponibilités en temps réel…'
                        : 'Disponibilités mises à jour en direct sur ce créneau.'}
                    </p>
                  )}
                </div>
              </CardContent>
            </Card>
          )}
        </div>

        <div className="space-y-6">
          <Suspense
            fallback={
              <div className="h-[400px] rounded-lg bg-muted/40 flex items-center justify-center text-muted-foreground">
                Chargement de la carte…
              </div>
            }
          >
            <Map
              concierges={mapConcierges}
              userLocation={userLocation}
              onMarkerClick={(id) => {
                const concierge = concierges.find(
                  c => parseInt(c.id.substring(0, 8), 16) === id
                );
                if (concierge) setSelectedConcierge(concierge.id);
              }}
              selectedId={selectedConcierge ? parseInt(selectedConcierge.substring(0, 8), 16) : null}
            />
          </Suspense>

          <div className="space-y-4">
            <h3 className="text-lg font-semibold">
              {conciergesError
                ? 'Conciergeries'
                : `${results.length} conciergerie${results.length > 1 ? 's' : ''} trouvée${results.length > 1 ? 's' : ''}`}
            </h3>
            {/* Une panne de chargement s'affichait « aucune conciergerie ne
                correspond à votre recherche » : une liste vide et un service
                indisponible se ressemblaient trait pour trait. */}
            {conciergesError ? (
              <div className="space-y-3">
                <p className="text-destructive">{conciergesError}</p>
                <Button variant="outline" onClick={() => refetchConcierges()}>
                  Réessayer
                </Button>
              </div>
            ) : (
              results.length === 0 && (
                <p className="text-muted-foreground">Aucune conciergerie ne correspond à votre recherche.</p>
              )
            )}
            {pageResults.map(({ c: concierge, distance }) => (
              <Card
                key={concierge.id}
                className={`cursor-pointer overflow-hidden transition-all hover:shadow-lg ${
                  selectedConcierge === concierge.id ? 'ring-2 ring-primary' : ''
                }`}
                onClick={() => setSelectedConcierge(concierge.id)}
              >
                {concierge.images && concierge.images.length > 0 && (
                  <img
                    src={assetUrl(concierge.images[0])}
                    alt={concierge.name}
                    className="w-full h-40 object-cover"
                  />
                )}
                <CardContent className="p-6">
                  <div className="flex justify-between items-start mb-4">
                    <div>
                      <h4 className="text-xl font-bold mb-1">
                        {/* La carte entière s'ouvre au clic ; ce bouton offre la même chose au
                            clavier et aux lecteurs d'écran (la carte n'est pas focusable). */}
                        <button
                          type="button"
                          className="text-left hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedConcierge(concierge.id);
                          }}
                        >
                          {concierge.name}
                        </button>
                      </h4>
                      {concierge.review_count !== undefined && (
                        <div className="mb-2">
                          <RatingDisplay
                            rating={concierge.average_rating ?? 0}
                            totalReviews={concierge.review_count || undefined}
                            size="sm"
                          />
                        </div>
                      )}
                      <div className="flex items-center gap-2">
                        <Badge variant="outline" className="bg-bike-blue/10 text-bike-blue border-bike-blue/20">
                          {concierge.city}
                        </Badge>
                        <HostStatusBadge status={concierge.host_status} />
                        {distance != null && (
                          <Badge variant="outline" className="bg-bike-orange/10 text-bike-orange border-bike-orange/20">
                            <NavIcon className="w-3 h-3 mr-1" />
                            {formatDistance(distance)}
                          </Badge>
                        )}
                      </div>
                    </div>
                    <div className="text-right">
                      <p className="text-2xl font-bold text-bike-green">{formatMoney(concierge.hourly_rate)}/h</p>
                      <p className="text-sm text-muted-foreground">{formatMoney(concierge.daily_rate)}/jour</p>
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

                    {availWindow && availability && availability[concierge.id] !== undefined && (
                      <div className="flex items-center">
                        <CalendarClock className="h-4 w-4 mr-2 text-bike-blue" />
                        {/* Trois états : libre, complet, inconnu. Un décompte
                            inconnu s'affichait « Complet sur ce créneau ». */}
                        {availability[concierge.id] === null ? (
                          <span className="text-muted-foreground">
                            Disponibilité indisponible pour le moment
                          </span>
                        ) : availability[concierge.id]! > 0 ? (
                          <span className="text-bike-green font-medium">
                            {availability[concierge.id]} place{availability[concierge.id]! > 1 ? 's' : ''} disponible
                            {availability[concierge.id]! > 1 ? 's' : ''} sur ce créneau
                          </span>
                        ) : (
                          <span className="text-destructive font-medium">Complet sur ce créneau</span>
                        )}
                      </div>
                    )}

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
                </CardContent>
              </Card>
            ))}

            {pageCount > 1 && (
              <nav
                className="flex items-center justify-between gap-2 pt-2"
                aria-label="Pagination des résultats"
              >
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setPage(currentPage - 1)}
                  disabled={currentPage === 1}
                >
                  Précédent
                </Button>
                <span className="text-sm text-muted-foreground" aria-live="polite">
                  Page {currentPage} sur {pageCount}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setPage(currentPage + 1)}
                  disabled={currentPage === pageCount}
                >
                  Suivant
                </Button>
              </nav>
            )}
          </div>
        </div>

        {selectedConciergeData && (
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
