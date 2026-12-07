import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { DisputeDTO } from '@/lib/apiTypes';
import { ApiError } from '@/lib/api';
import AdminDisputes from './AdminDisputes';

const listDisputes = vi.fn();
/** Page de `GET /disputes` contenant ces litiges. */
const pageOf = (list: { status?: string }[]) => ({
  disputes: list,
  total: list.length,
  limit: 20,
  offset: 0,
  counts: {
    open: list.filter((d) => (d.status ?? 'open') === 'open').length,
    closed: list.filter((d) => (d.status ?? 'open') !== 'open').length,
  },
});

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
    listDisputes.mockResolvedValue(pageOf([dispute()]));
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

  it('propose la photo du constat de non-présentation quand elle existe (Décision 2)', async () => {
    listDisputes.mockResolvedValue(
      pageOf([
        dispute({ reservations: { total_amount: 20, payment_status: 'partially_refunded', no_show_photo: true } as never }),
      ]),
    );
    renderPage();
    expect(await screen.findByRole('button', { name: /Voir la photo du constat/ })).toBeInTheDocument();
  });

  it("n'affiche aucun bouton photo sans photo conservée", async () => {
    listDisputes.mockResolvedValue(pageOf([dispute()]));
    renderPage();
    await screen.findByRole('button', { name: /Rejeter/ });
    expect(screen.queryByRole('button', { name: /Voir la photo du constat/ })).not.toBeInTheDocument();
  });

  it('rembourse une réservation déjà remboursée en partie, sur ce qui reste payé (Lot O)', async () => {
    listDisputes.mockResolvedValue(pageOf([
      dispute({
        reservations: { total_amount: 20, acquired_amount: 12, payment_status: 'partially_refunded' } as never,
      }),
    ]));
    resolveDispute.mockResolvedValue({});
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText(/reste payé : 12,00/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Rembourser/ }));
    const amount = await screen.findByLabelText(/Montant à rembourser/);
    // Pré-rempli avec le reste, pas avec le montant initial.
    expect(amount).toHaveValue(12);

    // Au-delà du reste : refusé avant l'appel.
    await user.clear(amount);
    await user.type(amount, '15');
    await user.click(screen.getByRole('button', { name: /Confirmer le remboursement/ }));
    expect(resolveDispute).not.toHaveBeenCalled();

    await user.clear(amount);
    await user.type(amount, '12');
    await user.click(screen.getByRole('button', { name: /Confirmer le remboursement/ }));
    await vi.waitFor(() => expect(resolveDispute).toHaveBeenCalledWith('d1', { refund_amount: 12, resolution: undefined }));
  });

  it('bloque le remboursement quand il ne reste rien de payé', async () => {
    listDisputes.mockResolvedValue(pageOf([
      dispute({ reservations: { total_amount: 20, acquired_amount: 0, payment_status: 'refunded' } as never }),
    ]));
    renderPage();

    expect(await screen.findByText(/déjà été intégralement remboursée/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Rembourser/ })).toBeDisabled();
    // Le rejet, lui, reste possible.
    expect(screen.getByRole('button', { name: /Rejeter/ })).toBeEnabled();
  });

  it('refuses a refund above the amount actually paid', async () => {
    listDisputes.mockResolvedValue(pageOf([dispute()]));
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
    listDisputes.mockResolvedValue(pageOf([dispute()]));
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

  it('pagine chaque onglet côté serveur et affiche les compteurs de toute la file', async () => {
    listDisputes.mockReset();
    listDisputes.mockImplementation((_scope: string, params: { status: string; offset: number }) =>
      Promise.resolve({
        disputes:
          params.status === 'open'
            ? [dispute({ id: `o${params.offset}`, reason: `Ouvert à ${params.offset}` })]
            : [dispute({ id: 'c1', status: 'rejected', reason: 'Déjà rejeté', resolution: 'Non fondé' })],
        total: params.status === 'open' ? 45 : 1,
        limit: 20,
        offset: params.offset,
        counts: { open: 45, closed: 1 },
      }),
    );
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText('Ouvert à 0')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Ouverts (45)' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Traités (1)' })).toBeInTheDocument();
    expect(listDisputes).toHaveBeenLastCalledWith('admin', { status: 'open', limit: 20, offset: 0 });

    expect(screen.getByText('Page 1 sur 3')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Page suivante' }));
    expect(await screen.findByText('Ouvert à 20')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Traités (1)' }));
    expect(await screen.findByText('Déjà rejeté')).toBeInTheDocument();
    expect(listDisputes).toHaveBeenLastCalledWith('admin', { status: 'closed', limit: 20, offset: 0 });
    expect(screen.queryByRole('button', { name: 'Page suivante' })).not.toBeInTheDocument();
  });

  it('ignore la réponse de l’onglet quitté arrivée après celle du nouvel onglet (Lot H)', async () => {
    let releaseOpen: (v: unknown) => void = () => {};
    const page = (status: string, reason: string) => ({
      disputes: [dispute({ id: status, status: status === 'open' ? 'open' : 'rejected', reason })],
      total: 1,
      limit: 20,
      offset: 0,
      counts: { open: 1, closed: 1 },
    });
    listDisputes.mockReset();
    // Premier chargement de « Ouverts » : rapide ; le rechargement qui suit reste en suspens.
    listDisputes
      .mockResolvedValueOnce(page('open', 'Premier ouvert'))
      .mockImplementation((_scope: string, params: { status: string }) =>
        params.status === 'open'
          ? new Promise((r) => (releaseOpen = r))
          : Promise.resolve(page('closed', 'Litige traité')),
      );
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByText('Premier ouvert')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /Traités/ }));
    expect(await screen.findByText('Litige traité')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /Ouverts/ }));
    await user.click(screen.getByRole('tab', { name: /Traités/ }));
    expect(await screen.findByText('Litige traité')).toBeInTheDocument();

    // La réponse de « Ouverts », partie avant, arrive enfin : elle n'écrit rien.
    releaseOpen(page('open', 'Réponse périmée'));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText('Réponse périmée')).not.toBeInTheDocument();
    expect(screen.getByText('Litige traité')).toBeInTheDocument();
  });
});
