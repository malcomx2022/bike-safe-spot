import { describe, it, expect } from 'vitest';
import { filterAndSortConcierges, paginate, type ConciergeLike } from './discovery';

const C = (over: Partial<ConciergeLike> & { id: string }): ConciergeLike => ({
  name: 'Parc',
  city: 'Lyon',
  address: '1 rue',
  hourly_rate: 3,
  capacity: 5,
  amenities: [],
  latitude: null,
  longitude: null,
  ...over,
});

const ids = (r: { c: ConciergeLike }[]) => r.map((x) => x.c.id);

describe('filterAndSortConcierges', () => {
  const data = [
    C({ id: 'a', name: 'Vélo Centre', city: 'Lyon', hourly_rate: 2, capacity: 10, amenities: ['couvert'] }),
    C({ id: 'b', name: 'Garage Nord', city: 'Paris', hourly_rate: 5, capacity: 2, amenities: ['couvert', 'vidéo'] }),
    C({ id: 'c', name: 'Abri Sud', city: 'Lyon', hourly_rate: 3, capacity: 4, amenities: [] }),
  ];

  it('filters by case-insensitive text over name/city/address', () => {
    expect(ids(filterAndSortConcierges(data, { search: 'lyon' })).sort()).toEqual(['a', 'c']);
    expect(ids(filterAndSortConcierges(data, { search: 'GARAGE' }))).toEqual(['b']);
  });

  it('filters by max hourly price', () => {
    expect(ids(filterAndSortConcierges(data, { maxPrice: 3 })).sort()).toEqual(['a', 'c']);
  });

  it('filters by minimum capacity', () => {
    expect(ids(filterAndSortConcierges(data, { minCapacity: 5 }))).toEqual(['a']);
  });

  it('requires ALL selected amenities', () => {
    expect(ids(filterAndSortConcierges(data, { amenities: ['couvert'] })).sort()).toEqual(['a', 'b']);
    expect(ids(filterAndSortConcierges(data, { amenities: ['couvert', 'vidéo'] }))).toEqual(['b']);
  });

  it('sorts by price ascending and descending', () => {
    expect(ids(filterAndSortConcierges(data, { sort: 'price_asc' }))).toEqual(['a', 'c', 'b']);
    expect(ids(filterAndSortConcierges(data, { sort: 'price_desc' }))).toEqual(['b', 'c', 'a']);
  });

  it('sorts by rating, then review count, unrated last', () => {
    const rated = [
      C({ id: 'none', average_rating: null, review_count: 0 }),
      C({ id: 'four-few', average_rating: 4, review_count: 2 }),
      C({ id: 'five', average_rating: 4.8, review_count: 1 }),
      C({ id: 'four-many', average_rating: 4, review_count: 9 }),
    ];
    expect(ids(filterAndSortConcierges(rated, { sort: 'rating' }))).toEqual(['five', 'four-many', 'four-few', 'none']);
  });

  it('sorts by distance and pushes un-geolocated items last', () => {
    const geo = [
      C({ id: 'far', latitude: 48.85, longitude: 2.35 }), // Paris
      C({ id: 'near', latitude: 45.76, longitude: 4.84 }), // Lyon
      C({ id: 'none' }), // no coordinates
    ];
    const result = filterAndSortConcierges(geo, { sort: 'distance', userLocation: { lat: 45.75, lng: 4.85 } });
    expect(ids(result)).toEqual(['near', 'far', 'none']);
    expect(result[0].distance).toBeGreaterThanOrEqual(0);
    expect(result[2].distance).toBeUndefined();
  });

  it('keeps a stable order among un-geolocated items under distance sort', () => {
    const geo = [
      C({ id: 'n1' }),
      C({ id: 'here', latitude: 45.75, longitude: 4.85 }),
      C({ id: 'n2' }),
    ];
    const result = filterAndSortConcierges(geo, { sort: 'distance', userLocation: { lat: 45.75, lng: 4.85 } });
    // Geolocated first; the two null-distance items keep their input order (n1 before n2).
    expect(ids(result)).toEqual(['here', 'n1', 'n2']);
  });

  it('returns all items unfiltered when no filters are given', () => {
    expect(filterAndSortConcierges(data, {})).toHaveLength(3);
  });
});

describe("paginate", () => {
  const items = Array.from({ length: 25 }, (_, i) => i + 1);

  it("slices the requested page", () => {
    expect(paginate(items, 1, 10).items).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(paginate(items, 3, 10).items).toEqual([21, 22, 23, 24, 25]);
    expect(paginate(items, 2, 10).pageCount).toBe(3);
  });

  it("clamps a page that no longer exists", () => {
    // A stricter filter shrank the result set while the user sat on page 3.
    const { items: shown, page } = paginate([1, 2, 3], 3, 10);
    expect(page).toBe(1);
    expect(shown).toEqual([1, 2, 3]);
    expect(paginate(items, 0, 10).page).toBe(1);
  });

  it("reports one page when there is nothing to show", () => {
    expect(paginate([], 1, 10)).toEqual({ items: [], page: 1, pageCount: 1 });
  });
});
