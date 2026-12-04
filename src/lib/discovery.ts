import { haversineKm, type LatLng } from "@/lib/geo";

/** Minimal shape the discovery filter/sort needs from a concierge. */
export interface ConciergeLike {
  id: string;
  name: string;
  city: string;
  address: string;
  hourly_rate: number | string;
  capacity: number | string;
  amenities?: string[] | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
  average_rating?: number | null;
  review_count?: number;
}

export type DiscoverySort = "relevance" | "price_asc" | "price_desc" | "distance" | "rating";

export interface DiscoveryFilters {
  /** Free-text matched against name / city / address (case-insensitive). */
  search?: string;
  /** Max hourly rate; `undefined` = no cap. */
  maxPrice?: number;
  /** Min capacity; `undefined` = no minimum. */
  minCapacity?: number;
  /** All of these amenities must be present. */
  amenities?: string[];
  sort?: DiscoverySort;
  /** Reference point for distance sort/display; `null`/absent = unknown. */
  userLocation?: LatLng | null;
}

export interface DiscoveryResult<T> {
  c: T;
  /** Distance in km from `userLocation`, when both it and the concierge are geolocated. */
  distance?: number;
}

/**
 * Pure filter + sort used by the discovery list (extracted from MapSection so it can be
 * unit-tested). Filters by text, max price, min capacity and required amenities, computes
 * distance when a reference point is known, and sorts by the requested criterion.
 * Items without a distance sort last under the "distance" criterion.
 */
export function filterAndSortConcierges<T extends ConciergeLike>(
  concierges: T[],
  filters: DiscoveryFilters,
): DiscoveryResult<T>[] {
  const q = (filters.search ?? "").trim().toLowerCase();
  const { maxPrice, minCapacity, userLocation } = filters;
  const amenities = filters.amenities ?? [];
  const sort = filters.sort ?? "relevance";

  const list = concierges
    .filter((c) => {
      if (q && !`${c.name} ${c.city} ${c.address}`.toLowerCase().includes(q)) return false;
      if (maxPrice !== undefined && Number(c.hourly_rate) > maxPrice) return false;
      if (minCapacity !== undefined && Number(c.capacity) < minCapacity) return false;
      if (amenities.length && !amenities.every((a) => (c.amenities || []).includes(a))) return false;
      return true;
    })
    .map((c) => ({
      c,
      distance:
        userLocation && c.latitude != null && c.longitude != null
          ? haversineKm(userLocation, { lat: Number(c.latitude), lng: Number(c.longitude) })
          : undefined,
    }));

  list.sort((x, y) => {
    if (sort === "price_asc") return Number(x.c.hourly_rate) - Number(y.c.hourly_rate);
    if (sort === "price_desc") return Number(y.c.hourly_rate) - Number(x.c.hourly_rate);
    if (sort === "rating") {
      // Mieux notés d'abord ; à note égale, le plus d'avis ; les sites sans avis en dernier.
      const xr = x.c.average_rating ?? null;
      const yr = y.c.average_rating ?? null;
      if (xr == null && yr == null) return 0;
      if (xr == null) return 1;
      if (yr == null) return -1;
      return yr - xr || (y.c.review_count ?? 0) - (x.c.review_count ?? 0);
    }
    if (sort === "distance") {
      // Items without a distance sort last; two such items keep their relative order
      // (a well-defined comparator — returning a positive value for both x,y and y,x
      // would violate the contract and can misorder them).
      if (x.distance == null && y.distance == null) return 0;
      if (x.distance == null) return 1;
      if (y.distance == null) return -1;
      return x.distance - y.distance;
    }
    return 0;
  });

  return list;
}

/** Default number of result cards rendered per page in the discovery list. */
export const PAGE_SIZE = 12;

/**
 * Slices results for display. `page` is clamped to the available range so a
 * shrinking result set (a filter that just got stricter, live availability
 * arriving) can never leave the caller stranded on an empty page.
 */
export function paginate<T>(items: T[], page: number, size = PAGE_SIZE) {
  const pageCount = Math.max(1, Math.ceil(items.length / size));
  const current = Math.min(Math.max(1, page), pageCount);
  const start = (current - 1) * size;
  return { items: items.slice(start, start + size), page: current, pageCount };
}
