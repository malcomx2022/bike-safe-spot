import { describe, it, expect } from 'vitest';
import { buildMapPopup } from './mapPopup';

const base = { name: 'Abri', address: '1 rue', price: 2, capacity: 8 };

describe('buildMapPopup', () => {
  it('sans créneau, annonce la capacité et non des places disponibles', () => {
    expect(buildMapPopup(base).textContent).toContain('Capacité : 8 vélos');
    expect(buildMapPopup({ ...base, available: null }).textContent).not.toMatch(/disponible/);
  });

  it('avec un créneau, annonce les places libres ou complet', () => {
    expect(buildMapPopup({ ...base, available: 3 }).textContent).toContain('3 places disponibles sur ce créneau');
    expect(buildMapPopup({ ...base, available: 1 }).textContent).toContain('1 place disponible sur ce créneau');
    expect(buildMapPopup({ ...base, available: 0 }).textContent).toContain('Complet sur ce créneau');
  });

  it('n’interprète jamais le nom ni l’adresse comme du HTML', () => {
    const el = buildMapPopup({ ...base, name: '<img src=x onerror=alert(1)>', address: '<b>gras</b>' });
    expect(el.querySelector('img')).toBeNull();
    expect(el.querySelector('b')).toBeNull();
    expect(el.textContent).toContain('<img src=x onerror=alert(1)>');
  });
});
