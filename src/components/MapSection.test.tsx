import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { ConciergeDTO } from '@/lib/apiTypes';
import MapSection from './MapSection';

// Autocomplétion d'adresse : choisir une suggestion fixe le point de référence des
// distances, ferme la liste et ne filtre pas les fiches sur le texte de l'adresse.

const suggestions = [
  { id: 'p1', name: '10 Rue de Rivoli, 75001 Paris, France', lat: 48.857, lng: 2.35 },
];
let geocodeResults: typeof suggestions = [];

vi.mock('@/hooks/useGeocode', () => ({
  geocodingEnabled: () => true,
  useGeocode: (q: string) => ({ results: q.trim().length >= 3 ? geocodeResults : [], failed: false }),
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/hooks/useAvailabilities', () => ({ useAvailabilities: () => ({ counts: null, loading: false }) }));
// Noms des fiches reçues par la carte au dernier rendu.
let mapNames: string[] = [];
vi.mock('./Map', () => ({
  default: (p: { concierges: Array<{ name: string }> }) => {
    mapNames = p.concierges.map((c) => c.name);
    return <div data-testid="map" />;
  },
}));
vi.mock('./ConciergeDetail', () => ({ default: () => null }));

const concierge = (over: Partial<ConciergeDTO>): ConciergeDTO =>
  ({
    description: '',
    address: '1 rue',
    postal_code: '00000',
    hourly_rate: 2,
    daily_rate: 15,
    capacity: 5,
    amenities: [],
    images: [],
    ...over,
  }) as ConciergeDTO;

let extraConcierges: ConciergeDTO[] = [];

vi.mock('@/hooks/useConcierges', () => ({
  useConcierges: () => ({
    concierges: [
      concierge({ id: 'aaaaaaaa-1', name: 'Garage Lyon', city: 'Lyon', latitude: 45.76, longitude: 4.84, average_rating: null, review_count: 0 }),
      concierge({ id: 'bbbbbbbb-2', name: 'Abri Paris', city: 'Paris', latitude: 48.86, longitude: 2.35, average_rating: 4.5, review_count: 12 }),
      ...extraConcierges,
    ],
    loading: false,
    error: null,
    refetch: vi.fn(),
  }),
}));

const setup = () =>
  render(
    <MemoryRouter>
      <MapSection />
    </MemoryRouter>
  );

describe('MapSection — adresse de référence', () => {
  beforeEach(() => {
    geocodeResults = suggestions;
  });

  it('choisir une suggestion ferme la liste, garde toutes les fiches et les classe par distance', async () => {
    const user = userEvent.setup();
    setup();
    const input = screen.getByRole('textbox', { name: 'Rechercher' });
    await user.type(input, 'rivoli');
    // Le texte tapé filtre encore les fiches tant qu'aucune adresse n'est choisie.
    expect(screen.getByText('0 conciergerie trouvée')).toBeInTheDocument();

    const list = screen.getByRole('listbox', { name: 'Adresses suggérées' });
    await user.click(within(list).getByRole('option', { name: /10 Rue de Rivoli/ }));

    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(input).toHaveValue('');
    expect(screen.getByText(/Autour de :/)).toHaveTextContent('10 Rue de Rivoli, 75001 Paris, France');
    expect(screen.getByText('2 conciergeries trouvées')).toBeInTheDocument();
    const names = screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent);
    expect(names).toEqual(['Abri Paris', 'Garage Lyon']);

    await user.click(screen.getByRole('button', { name: "Effacer l'adresse de référence" }));
    expect(screen.queryByText(/Autour de :/)).not.toBeInTheDocument();
  });

  it('Échap ferme la liste sans rien choisir', async () => {
    const user = userEvent.setup();
    setup();
    const input = screen.getByRole('textbox', { name: 'Rechercher' });
    await user.type(input, 'rivoli');
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(input).toHaveValue('rivoli');
  });

  it('affiche la note et le nombre d’avis de chaque fiche, et trie par note', async () => {
    const user = userEvent.setup();
    setup();
    const card = (name: string) => screen.getByRole('heading', { level: 4, name }).parentElement!;
    expect(card('Abri Paris')).toHaveTextContent('4.5');
    expect(card('Abri Paris')).toHaveTextContent('(12 avis)');
    expect(card('Garage Lyon')).toHaveTextContent("Pas encore d'avis");
    // Le nom ouvre la fiche au clavier (la carte cliquable n'est pas focusable).
    expect(screen.getByRole('button', { name: 'Abri Paris' })).toBeInTheDocument();

    await user.click(screen.getByRole('combobox', { name: 'Trier' }));
    await user.click(screen.getByRole('option', { name: 'Mieux notés' }));
    const names = screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent);
    expect(names).toEqual(['Abri Paris', 'Garage Lyon']);
  });
});

describe('MapSection — carte', () => {
  afterEach(() => {
    extraConcierges = [];
  });

  // Mapbox lit `null` comme 0 : sans ce filtre, la fiche partait au large de l'Afrique et
  // la carte dézoomait sur le monde entier pour l'englober.
  it('garde dans la liste une fiche sans coordonnées, sans la poser sur la carte', async () => {
    extraConcierges = [
      concierge({ id: 'cccccccc-3', name: 'Site sans GPS', city: 'Lyon', latitude: null, longitude: null, average_rating: null, review_count: 0 }),
    ];
    setup();
    await screen.findByTestId('map');
    expect(screen.getByText('3 conciergeries trouvées')).toBeInTheDocument();
    expect([...mapNames].sort()).toEqual(['Abri Paris', 'Garage Lyon']);
  });
});
