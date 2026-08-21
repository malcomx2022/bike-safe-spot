import { useEffect, useState } from 'react';

export interface GeoResult {
  id: string;
  name: string;
  lat: number;
  lng: number;
}

const TOKEN = import.meta.env.VITE_MAPBOX_TOKEN as string | undefined;

/** Address geocoding is only available when a Mapbox token is configured. */
export function geocodingEnabled(): boolean {
  return Boolean(TOKEN);
}

/**
 * Debounced forward geocoding (Mapbox). Returns [] when disabled or query too short.
 *
 * `failed` distingue « aucune adresse ne correspond » de « la recherche n'a pas
 * abouti » : le hook gardait silencieusement les résultats de la frappe
 * précédente, qui semblaient donc répondre à la saisie en cours.
 */
export function useGeocode(query: string): { results: GeoResult[]; failed: boolean } {
  const [results, setResults] = useState<GeoResult[]>([]);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!TOKEN || query.trim().length < 3) {
      setResults([]);
      setFailed(false);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const url =
          `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(query)}.json` +
          `?access_token=${TOKEN}&autocomplete=true&limit=5&language=fr`;
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) {
          setResults([]);
          setFailed(true);
          return;
        }
        const data = await res.json();
        setFailed(false);
        setResults(
          (data.features ?? []).map((f: { id: string; place_name: string; center: [number, number] }) => ({
            id: f.id,
            name: f.place_name,
            lng: f.center[0],
            lat: f.center[1],
          })),
        );
      } catch (err) {
        // Une annulation (frappe suivante) n'est pas un échec de recherche.
        if ((err as Error)?.name === 'AbortError') return;
        setResults([]);
        setFailed(true);
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  return { results, failed };
}
