import { describe, it, expect, vi, afterEach } from 'vitest';
import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Map from './Map';

// mapbox-gl demande WebGL, absent de jsdom : double minimal qui reproduit ce que la carte
// fait des repères et des bulles. Comme Mapbox, un clic sur un repère remonte à la carte,
// qui ouvre ou ferme sa bulle ; retirer le repère retire aussi sa bulle.
vi.mock('mapbox-gl/dist/mapbox-gl.css', () => ({}));
vi.mock('mapbox-gl', () => {
  class FakeMap {
    container: HTMLElement;
    constructor({ container }: { container: HTMLElement }) {
      this.container = container;
    }
    addControl() {}
    on(event: string, cb: () => void) {
      if (event === 'load') setTimeout(cb);
    }
    fitBounds() {}
    remove() {}
  }
  class Popup {
    content?: HTMLElement;
    setDOMContent(node: HTMLElement) {
      this.content = node;
      return this;
    }
    addTo(map: FakeMap) {
      if (this.content) map.container.appendChild(this.content);
      return this;
    }
    remove() {
      this.content?.remove();
      return this;
    }
    isOpen() {
      return !!this.content?.isConnected;
    }
  }
  class Marker {
    el: HTMLElement;
    popup?: Popup;
    map?: FakeMap;
    constructor(el: HTMLElement) {
      this.el = el;
    }
    setLngLat() {
      return this;
    }
    setPopup(popup: Popup) {
      this.popup = popup;
      return this;
    }
    getPopup() {
      return this.popup;
    }
    getElement() {
      return this.el;
    }
    onMapClick = (e: Event) => {
      if (!this.popup || !this.map || !this.el.contains(e.target as Node)) return;
      if (this.popup.isOpen()) this.popup.remove();
      else this.popup.addTo(this.map);
    };
    addTo(map: FakeMap) {
      this.map = map;
      map.container.appendChild(this.el);
      map.container.addEventListener('click', this.onMapClick);
      return this;
    }
    remove() {
      this.popup?.remove();
      this.el.remove();
      this.map?.container.removeEventListener('click', this.onMapClick);
      return this;
    }
  }
  class LngLatBounds {
    extend() {
      return this;
    }
  }
  class NavigationControl {}
  return { default: { Map: FakeMap, Marker, Popup, LngLatBounds, NavigationControl } };
});

const site = (available: number | null) => ({
  id: 1,
  name: 'Vélo Part-Dieu',
  address: '5 place Charles Béraudier, Lyon',
  lat: 45.76,
  lng: 4.86,
  price: 2,
  capacity: 10,
  available,
});

// Comme MapSection : un clic sélectionne la fiche (nouveau rendu) et la liste passée à la
// carte est un nouveau tableau à chaque rendu.
const Harness = ({ available = null }: { available?: number | null }) => {
  const [selected, setSelected] = useState<number | null>(null);
  return <Map concierges={[site(available)]} selectedId={selected} onMarkerClick={setSelected} />;
};

describe('Map — bulle d’un repère', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('reste ouverte après le clic qui sélectionne la fiche, et suit les places du créneau', async () => {
    vi.stubEnv('VITE_MAPBOX_TOKEN', 'pk.test');
    const user = userEvent.setup();
    const { rerender } = render(<Harness />);

    const marker = await screen.findByRole('button', { name: 'Vélo Part-Dieu — voir la conciergerie' });
    await user.click(marker);

    // Même repère, marqué sélectionné : il n'a pas été recréé (ce qui fermait la bulle).
    expect(marker).toBeInTheDocument();
    expect(marker).toHaveClass('map-marker--selected');
    expect(screen.getByRole('heading', { name: 'Vélo Part-Dieu' })).toBeInTheDocument();
    expect(screen.getByText('Capacité : 10 vélos')).toBeInTheDocument();

    // Un créneau choisi : la bulle ouverte affiche les places libres, sans se fermer.
    rerender(<Harness available={3} />);
    expect(screen.getByText('3 places disponibles sur ce créneau')).toBeInTheDocument();
    expect(screen.queryByText('Capacité : 10 vélos')).not.toBeInTheDocument();
  });
});
