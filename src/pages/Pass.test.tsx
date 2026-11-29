import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import Pass from './Pass';

const config = vi.hoisted(() => ({ current: undefined as Record<string, unknown> | undefined }));
const concierges = vi.hoisted(() => ({
  current: { concierges: [] as Record<string, unknown>[], loading: false, error: null as string | null },
}));

vi.mock('@/hooks/useConfig', () => ({ useConfig: () => config.current }));
vi.mock('@/hooks/useConcierges', () => ({ useConcierges: () => concierges.current }));
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: null, userRole: null, loading: false, signOut: vi.fn() }),
}));

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/pass']}>
      <Routes>
        <Route path="/pass" element={<Pass />} />
        <Route path="/" element={<p>Accueil</p>} />
      </Routes>
    </MemoryRouter>,
  );

describe('Pass', () => {
  beforeEach(() => {
    config.current = undefined;
    concierges.current = {
      concierges: [
        { monthly_rate: 30, daily_rate: 9, hourly_rate: 3 },
        { monthly_rate: 19.9, daily_rate: 7, hourly_rate: 2 },
        { monthly_rate: null, daily_rate: 5, hourly_rate: 1.5 },
      ],
      loading: false,
      error: null,
    };
  });

  it('affiche, par formule, le plus bas tarif publié par les sites', () => {
    renderPage();
    expect(screen.getByRole('heading', { level: 1, name: /pass/i })).toBeInTheDocument();
    expect(screen.getByText(/dès 19,90\s€/)).toBeInTheDocument();
    expect(screen.getByText(/dès 5,00\s€/)).toBeInTheDocument();
    expect(screen.getByText(/dès 1,50\s€/)).toBeInTheDocument();
  });

  it('dit qu’aucun site ne propose encore le pass mensuel', () => {
    concierges.current.concierges = [{ monthly_rate: null, daily_rate: 5, hourly_rate: 1 }];
    renderPage();
    // Mensuel et annuel dépendent tous deux du tarif mensuel des sites.
    expect(screen.getAllByText('Aucun site ne le propose encore')).toHaveLength(2);
  });

  it('affiche le pass annuel à dix mensualités du site le moins cher', () => {
    renderPage();
    expect(screen.getByText('Pass annuel')).toBeInTheDocument();
    expect(screen.getByText(/dès 199,00\s€/)).toBeInTheDocument();
  });

  it('annonce le renouvellement automatique et la résiliation depuis « Mon pass »', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: 'Le pass se renouvelle-t-il automatiquement ?' }));
    expect(await screen.findByText(/reconduits et prélevés à chaque échéance/)).toBeInTheDocument();
  });

  it('montre le chargement puis l’indisponibilité des tarifs', () => {
    concierges.current = { concierges: [], loading: true, error: null };
    const { unmount } = renderPage();
    expect(screen.getAllByText('Chargement des tarifs…').length).toBeGreaterThan(0);
    unmount();

    concierges.current = { concierges: [], loading: false, error: 'Panne' };
    renderPage();
    expect(screen.getAllByText('Tarif indisponible').length).toBeGreaterThan(0);
  });

  it('masque l’accès ponctuel quand il est désactivé', () => {
    config.current = { passes_enabled: true, hourly_enabled: false };
    renderPage();
    expect(screen.queryByText('Accès ponctuel')).toBeNull();
    expect(screen.getByText('Pass journée')).toBeInTheDocument();
  });

  it('renvoie à l’accueil quand les pass sont désactivés', () => {
    config.current = { passes_enabled: false, hourly_enabled: true };
    renderPage();
    expect(screen.getByText('Accueil')).toBeInTheDocument();
  });

  it('mène à la carte pour choisir un site', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getAllByRole('button', { name: 'Choisir un site' })[0]);
    expect(await screen.findByText('Accueil')).toBeInTheDocument();
  });
});
