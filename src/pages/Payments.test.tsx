import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ApiError } from '@/lib/api';
import Payments from './Payments';

const listReservations = vi.fn();

// Objet stable : la page recharge à chaque changement de `user`.
const auth = {
  user: { id: 'u1', email: 'c@example.com', role: 'cyclist' },
  userRole: 'cyclist',
  loading: false,
  signOut: vi.fn(),
};
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, api: { listReservations: (...a: unknown[]) => listReservations(...a) } };
});

const renderPage = () =>
  render(
    <MemoryRouter>
      <Payments />
    </MemoryRouter>,
  );

describe('Payments', () => {
  beforeEach(() => listReservations.mockReset());

  it('distingue une panne d’un compte sans paiement, et permet de réessayer', async () => {
    listReservations.mockRejectedValueOnce(new ApiError(500, 'Service indisponible')).mockResolvedValueOnce([]);
    renderPage();
    expect(await screen.findByText('Chargement impossible')).toBeInTheDocument();
    expect(screen.getByText('Service indisponible')).toBeInTheDocument();
    expect(screen.queryByText('Aucun paiement en attente.')).not.toBeInTheDocument();

    await userEvent.setup().click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByText('Aucun paiement en attente.')).toBeInTheDocument();
    expect(listReservations).toHaveBeenCalledTimes(2);
  });
});
