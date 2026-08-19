import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { DisputeDTO } from '@/lib/apiTypes';
import { ApiError } from '@/lib/api';
import AdminDisputes from './AdminDisputes';

const listDisputes = vi.fn();
const rejectDispute = vi.fn();
const resolveDispute = vi.fn();

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'a1', email: 'admin@example.com', role: 'admin' },
    userRole: 'admin',
    loading: false,
    signOut: vi.fn(),
  }),
}));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    api: {
      listDisputes: (...a: unknown[]) => listDisputes(...a),
      rejectDispute: (...a: unknown[]) => rejectDispute(...a),
      resolveDispute: (...a: unknown[]) => resolveDispute(...a),
    },
  };
});

const dispute = (over: Partial<DisputeDTO> = {}): DisputeDTO =>
  ({
    id: 'd1',
    reservation_id: '1c1726cf-0000-4000-8000-000000000001',
    cyclist_id: 'c1',
    reason: 'Vélo rendu endommagé',
    status: 'open',
    resolution: null,
    refund_amount: null,
    resolved_by: null,
    resolved_at: null,
    created_at: '2031-01-02T09:00:00.000Z',
    updated_at: '2031-01-02T09:00:00.000Z',
    cyclist_profile: { id: 'c1', email: 'jean@example.com', full_name: 'Jean Cycliste' },
    reservations: { total_amount: 20, payment_status: 'paid', concierge_services: { name: 'Conciergerie A' } },
    ...over,
  }) as DisputeDTO;

const renderPage = () =>
  render(
    <MemoryRouter>
      <AdminDisputes />
    </MemoryRouter>,
  );

describe('AdminDisputes', () => {
  beforeEach(() => {
    rejectDispute.mockClear();
    resolveDispute.mockClear();
  });

  it('requires a reason before rejecting, and sends it', async () => {
    listDisputes.mockResolvedValue([dispute()]);
    rejectDispute.mockResolvedValue(dispute({ status: 'rejected' }));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: /Rejeter/ }));
    expect(await screen.findByText('Rejeter le litige')).toBeInTheDocument();

    // Un rejet muet laissait le cycliste sans explication.
    await user.click(screen.getByRole('button', { name: /Confirmer le rejet/ }));
    expect(rejectDispute).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText('Motif du refus'), 'Dommage antérieur au dépôt');
    await user.click(screen.getByRole('button', { name: /Confirmer le rejet/ }));

    await vi.waitFor(() => expect(rejectDispute).toHaveBeenCalledWith('d1', 'Dommage antérieur au dépôt'));
  });

  it('disables the refund the server would reject anyway', async () => {
    listDisputes.mockResolvedValue([
      dispute({ reservations: { total_amount: 20, payment_status: 'partially_refunded' } as never }),
    ]);
    renderPage();

    expect(await screen.findByText(/déjà été partiellement remboursée/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Rembourser/ })).toBeDisabled();
    // Le rejet, lui, reste possible.
    expect(screen.getByRole('button', { name: /Rejeter/ })).toBeEnabled();
  });

  it('refuses a refund above the amount actually paid', async () => {
    listDisputes.mockResolvedValue([dispute()]);
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: /Rembourser/ }));
    const amount = await screen.findByLabelText(/Montant à rembourser/);
    await user.clear(amount);
    await user.type(amount, '999');
    await user.click(screen.getByRole('button', { name: /Confirmer le remboursement/ }));

    expect(resolveDispute).not.toHaveBeenCalled();
  });

  it('warns that the refund cannot be undone', async () => {
    listDisputes.mockResolvedValue([dispute()]);
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: /Rembourser/ }));
    expect(await screen.findByText(/ne peut pas être annulé/)).toBeInTheDocument();
  });

  it('shows a load failure instead of an empty queue', async () => {
    listDisputes.mockImplementation(() => Promise.reject(new ApiError(500, 'Serveur indisponible')));
    renderPage();

    expect(await screen.findByText('Serveur indisponible')).toBeInTheDocument();
    expect(screen.queryByText('Aucun litige en attente.')).not.toBeInTheDocument();
  });
});
