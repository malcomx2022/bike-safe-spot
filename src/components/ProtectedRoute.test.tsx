import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import appSource from '../App.tsx?raw';

const authState = vi.hoisted(() => ({
  loading: false,
  role: null as 'cyclist' | 'owner' | 'admin' | null,
}));
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    loading: authState.loading,
    user: authState.role ? { id: 'u1', email: 'u@example.com', role: authState.role } : null,
    userRole: authState.role,
  }),
}));

import ProtectedRoute from './ProtectedRoute';

function renderAt(roles?: ('cyclist' | 'owner' | 'admin')[]) {
  return render(
    <MemoryRouter initialEntries={['/prive']}>
      <Routes>
        <Route path="/" element={<p>Accueil</p>} />
        <Route path="/auth" element={<p>Connexion</p>} />
        <Route
          path="/prive"
          element={
            <ProtectedRoute roles={roles}>
              <p>Contenu réservé</p>
            </ProtectedRoute>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
}

describe('ProtectedRoute', () => {
  beforeEach(() => {
    authState.loading = false;
    authState.role = null;
  });

  it('attend la session sans rediriger', () => {
    authState.loading = true;
    renderAt(['admin']);
    expect(screen.getByRole('status', { name: 'Chargement…' })).toBeInTheDocument();
    expect(screen.queryByText('Accueil')).not.toBeInTheDocument();
  });

  it('envoie une personne non connectée à la connexion', () => {
    renderAt();
    expect(screen.getByText('Connexion')).toBeInTheDocument();
  });

  it('renvoie à l’accueil sans session sur une page de rôle', () => {
    renderAt(['owner']);
    expect(screen.getByText('Accueil')).toBeInTheDocument();
  });

  it('renvoie un mauvais rôle à l’accueil', () => {
    authState.role = 'owner';
    renderAt(['admin']);
    expect(screen.getByText('Accueil')).toBeInTheDocument();
    expect(screen.queryByText('Contenu réservé')).not.toBeInTheDocument();
  });

  it('affiche la page au bon rôle', () => {
    authState.role = 'admin';
    renderAt(['admin']);
    expect(screen.getByText('Contenu réservé')).toBeInTheDocument();
  });

  it('laisse passer toute personne connectée quand aucun rôle n’est exigé', () => {
    authState.role = 'cyclist';
    renderAt();
    expect(screen.getByText('Contenu réservé')).toBeInTheDocument();
  });
});

describe('App.tsx : chaque route réservée passe par la garde', () => {
  const routes = [...appSource.matchAll(/<Route path="([^"]+)" element=\{(.+?)\} \/>/g)].map(([, path, element]) => ({
    path,
    element,
  }));

  it('trouve les routes', () => {
    expect(routes.length).toBeGreaterThan(40);
  });

  it.each([
    ['/admin', '["admin"]'],
    ['/owner', '["owner"]'],
  ])('les pages %s exigent le rôle %s', (prefix, roles) => {
    const scoped = routes.filter((r) => r.path === prefix || r.path.startsWith(`${prefix}/`));
    expect(scoped.length).toBeGreaterThan(0);
    for (const r of scoped) expect(r.element, r.path).toContain(`<ProtectedRoute roles={${roles}}>`);
  });

  it('les pages de compte exigent une session ; /acces et /controle restent ouverts (hors ligne)', () => {
    const account = ['/reservations', '/passes', '/payments', '/profile', '/disputes', '/operator', '/receipt/:id'];
    for (const path of account) {
      expect(routes.find((r) => r.path === path)?.element, path).toContain('<ProtectedRoute');
    }
    for (const path of ['/acces', '/controle']) {
      expect(routes.find((r) => r.path === path)?.element, path).not.toContain('ProtectedRoute');
    }
  });
});
