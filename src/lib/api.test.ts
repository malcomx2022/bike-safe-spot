import { describe, it, expect } from 'vitest';
import { assetUrl } from './api';

describe('assetUrl', () => {
  it('passes through absolute http(s) URLs unchanged', () => {
    expect(assetUrl('https://cdn.example.com/x.jpg')).toBe('https://cdn.example.com/x.jpg');
    expect(assetUrl('http://x/y.png')).toBe('http://x/y.png');
    expect(assetUrl('//cdn/x.png')).toBe('//cdn/x.png');
  });

  it('passes through data URIs unchanged', () => {
    expect(assetUrl('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
  });

  it('prefixes a relative /uploads path with the API origin', () => {
    // Default API origin is http://localhost:4000 (VITE_API_URL without /api).
    expect(assetUrl('/uploads/a.jpg')).toBe('http://localhost:4000/uploads/a.jpg');
  });

  it('inserts a slash when the path is missing one', () => {
    expect(assetUrl('uploads/a.jpg')).toBe('http://localhost:4000/uploads/a.jpg');
  });

  it('returns falsy input unchanged', () => {
    expect(assetUrl('')).toBe('');
  });
});
