import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import NotFound from './NotFound';

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: null, loading: false, userRole: null, signOut: vi.fn() }),
}));

describe('NotFound (Lot O)', () => {
  it('annonce la page introuvable en français, dans le contenu principal', () => {
    render(
      <MemoryRouter initialEntries={['/adresse-inconnue']}>
        <NotFound />
      </MemoryRouter>,
    );
    const main = screen.getByRole('main');
    expect(main).toHaveAttribute('id', 'contenu');
    expect(screen.getByRole('heading', { level: 1, name: 'Page introuvable' })).toBeInTheDocument();
    expect(screen.getByText('/adresse-inconnue')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: "Retour à l'accueil" })).toHaveAttribute('href', '/');
    expect(screen.queryByText(/Oops|Page not found/)).not.toBeInTheDocument();
  });
});
