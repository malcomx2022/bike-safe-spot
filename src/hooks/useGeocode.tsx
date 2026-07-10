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

/** Debounced forward geocoding (Mapbox). Returns [] when disabled or query too short. */
export function useGeocode(query: string): GeoResult[] {
  const [results, setResults] = useState<GeoResult[]>([]);

  useEffect(() => {
    if (!TOKEN || query.trim().length < 3) {
      setResults([]);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const url =
          `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(query)}.json` +
          `?access_token=${TOKEN}&autocomplete=true&limit=5&language=fr`;
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) return;
        const data = await res.json();
        setResults(
          (data.features ?? []).map((f: { id: string; place_name: string; center: [number, number] }) => ({
            id: f.id,
            name: f.place_name,
            lng: f.center[0],
            lat: f.center[1],
          })),
        );
      } catch {
        /* aborted or offline — leave results as-is */
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  return results;
}
