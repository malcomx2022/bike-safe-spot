import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import TermsUpdateDialog from './TermsUpdateDialog';

const acceptTerms = vi.fn();
const signOut = vi.fn();
let user: Record<string, unknown> | null = null;

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user, acceptTerms, signOut }),
}));

const renderAt = (path = '/') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <TermsUpdateDialog />
    </MemoryRouter>,
  );

describe('TermsUpdateDialog', () => {
  beforeEach(() => {
    acceptTerms.mockReset().mockResolvedValue(undefined);
    signOut.mockReset();
    user = {
      id: 'u1',
      email: 'u@example.com',
      role: 'cyclist',
      terms_version: '2026-12-03.3',
      terms_required_version: '2026-12-04.1',
      terms_current: false,
    };
  });

  it('ne s’affiche pas quand la version acceptée est la bonne', () => {
    user = { ...user, terms_current: true };
    renderAt();
    expect(screen.queryByText('Nos conditions évoluent')).toBeNull();
  });

  it('laisse lire les CGU sans bloquer', () => {
    renderAt('/cgu');
    expect(screen.queryByText('Nos conditions évoluent')).toBeNull();
  });

  it('exige la case cochée puis accepte la version en vigueur', async () => {
    renderAt();
    const accept = screen.getByRole('button', { name: "J'accepte" });
    expect(accept).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(accept).toBeEnabled();
    fireEvent.click(accept);
    await waitFor(() => expect(acceptTerms).toHaveBeenCalledWith('2026-12-04.1'));
  });

  it('permet de se déconnecter', () => {
    renderAt();
    fireEvent.click(screen.getByRole('button', { name: 'Se déconnecter' }));
    expect(signOut).toHaveBeenCalled();
  });
});
