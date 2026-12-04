import { describe, it, expect, vi, beforeEach } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Navigation from './Navigation';

const authState = {
  user: null as { id: string; email: string; role: string } | null,
  signOut: vi.fn(),
};

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => authState,
}));

const renderNav = (userType: string) =>
  render(
    <MemoryRouter>
      <Navigation userType={userType} />
    </MemoryRouter>,
  );

describe('Navigation', () => {
  beforeEach(() => {
    authState.user = null;
  });

  it('hides every private entry from a signed-out visitor', () => {
    renderNav('user');

    expect(screen.getByRole('button', { name: 'Connexion' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Inscription' })).toBeInTheDocument();
    for (const label of ['Mes réservations', 'Paiements', 'Litiges', 'Profil', 'Plus']) {
      expect(screen.queryByText(label)).not.toBeInTheDocument();
    }
  });

  it('shows the cyclist entries once signed in, and no auth buttons', () => {
    authState.user = { id: '1', email: 'cycliste@example.com', role: 'cyclist' };
    renderNav('cyclist');

    expect(screen.getByText('Carte')).toBeInTheDocument();
    expect(screen.getByText('Mes réservations')).toBeInTheDocument();
    expect(screen.getByText('Plus')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Connexion' })).not.toBeInTheDocument();
    // Les entrées secondaires vivent dans le menu « Plus », fermé au montage.
    expect(screen.queryByText('Paiements')).not.toBeInTheDocument();
  });

  it('mène l’hôte aux litiges visant ses conciergeries (menu « Plus »)', async () => {
    authState.user = { id: '1', email: 'hote@example.com', role: 'owner' };
    renderNav('owner');
    await userEvent.setup().click(screen.getByText('Plus'));
    expect(await screen.findByRole('menuitem', { name: /Litiges/ })).toBeInTheDocument();
  });

  it('keeps the admin bar short: secondary entries stay in the "Plus" menu', () => {
    authState.user = { id: '1', email: 'admin@example.com', role: 'admin' };
    renderNav('admin');

    for (const label of ['Dashboard', 'Conciergeries', 'Utilisateurs', 'Litiges']) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    for (const label of ['Commissions', 'Reversements', 'Grand-livre', 'Reporting', 'Audit']) {
      expect(screen.queryByText(label)).not.toBeInTheDocument();
    }
  });

  it('propose un lien d’évitement qui donne le focus au contenu principal', async () => {
    render(
      <MemoryRouter>
        <Navigation userType="user" />
        <main>Contenu</main>
      </MemoryRouter>,
    );
    const skip = screen.getByRole('link', { name: 'Aller au contenu' });
    skip.click();
    expect(document.activeElement).toBe(screen.getByRole('main'));
    expect(screen.getByRole('navigation', { name: 'Navigation principale' })).toBeInTheDocument();
  });
});
