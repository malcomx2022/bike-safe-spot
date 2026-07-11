import { describe, it, expect } from 'vitest';
import { haversineKm, formatDistance } from './geo';

describe('haversineKm', () => {
  it('is zero for identical points', () => {
    expect(haversineKm({ lat: 45.75, lng: 4.85 }, { lat: 45.75, lng: 4.85 })).toBe(0);
  });

  it('matches the known Paris–Lyon great-circle distance (~392 km)', () => {
    const paris = { lat: 48.8566, lng: 2.3522 };
    const lyon = { lat: 45.764, lng: 4.8357 };
    expect(haversineKm(paris, lyon)).toBeGreaterThan(390);
    expect(haversineKm(paris, lyon)).toBeLessThan(395);
  });

  it('is symmetric', () => {
    const a = { lat: 45, lng: 4 };
    const b = { lat: 46, lng: 5 };
    expect(haversineKm(a, b)).toBeCloseTo(haversineKm(b, a), 10);
  });
});

describe('formatDistance', () => {
  it('renders metres below 1 km', () => {
    expect(formatDistance(0.42)).toBe('420 m');
  });
  it('renders kilometres with one decimal at/above 1 km', () => {
    expect(formatDistance(3.14159)).toBe('3.1 km');
  });
  it('returns empty string for non-finite input', () => {
    expect(formatDistance(NaN)).toBe('');
    expect(formatDistance(Infinity)).toBe('');
  });
});
