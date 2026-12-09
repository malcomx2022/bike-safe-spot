import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ApiError } from '@/lib/api';
import OperatorSite from './OperatorSite';

const getOperatorSite = vi.fn();
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'u1', email: 'h@example.com', role: 'owner' }, userRole: 'owner', loading: false, signOut: vi.fn() }),
}));
vi.mock('@/components/Navigation', () => ({ default: () => null }));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, api: { getOperatorSite: (...a: unknown[]) => getOperatorSite(...a) } };
});

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/operator/o1/sites/s1']}>
      <Routes>
        <Route path="/operator/:orgId/sites/:siteId" element={<OperatorSite />} />
      </Routes>
    </MemoryRouter>,
  );

describe('OperatorSite', () => {
  it('lot AF (F7) — garde un titre de niveau 1 pendant le chargement et en erreur', async () => {
    let fail: (e: unknown) => void = () => {};
    getOperatorSite.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
    renderPage();
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
    fail(new ApiError(403, 'Accès refusé'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Accès refusé');
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeInTheDocument();
  });
});
