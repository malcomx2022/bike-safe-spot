import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { CommissionDTO } from '@/lib/apiTypes';
import { ApiError } from '@/lib/api';
import { adminCommissionsPage } from '@/test/adminCommissionsPage';
import { Toaster } from '@/components/ui/toaster';
import AdminCommissions from './AdminCommissions';

const adminCommissions = vi.fn();
const getCommissionSettings = vi.fn();
const commissionSettingsHistory = vi.fn();
const createCommissionSettings = vi.fn();
const refundReservation = vi.fn();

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
      adminCommissions: (...a: unknown[]) => adminCommissions(...a),
      getCommissionSettings: (...a: unknown[]) => getCommissionSettings(...a),
      commissionSettingsHistory: (...a: unknown[]) => commissionSettingsHistory(...a),
      createCommissionSettings: (...a: unknown[]) => createCommissionSettings(...a),
      refundReservation: (...a: unknown[]) => refundReservation(...a),
      listOverstays: () => Promise.resolve({ count: 0, amount: 0, overstays: [] }),
    },
  };
});

const commission = (over: Partial<CommissionDTO> = {}): CommissionDTO =>
  ({
    id: 'c1',
    reservation_id: '1c1726cf-0000-4000-8000-000000000001',
    owner_id: 'o1',
    commission_amount: 2,
    platform_amount: 2,
    owner_payout_amount: 8,
    commission_rate: 0.2,
    fixed_fee: 0,
    status: 'pending',
    paid_at: null,
    payout_id: null,
    created_at: '2031-01-02T09:00:00.000Z',
    owner_profile: { id: 'o1', full_name: 'Alice Propriétaire', email: 'alice@example.com' },
    reservations: { total_amount: 10, concierge_services: { name: 'Conciergerie A' } },
    ...over,
  }) as CommissionDTO;

// `App.tsx` monte le Toaster : sans lui, les messages de validation ne sont
// rendus nulle part et ne peuvent pas être vérifiés.
/** Sert une liste en mémoire comme le ferait le serveur paginé (lot C). */
const serve = (rows: CommissionDTO[]) =>
  adminCommissions.mockImplementation(async (params: { status?: string; limit?: number; offset?: number } = {}) =>
    adminCommissionsPage(rows, params),
  );

const renderPage = () =>
  render(
    <MemoryRouter>
      <AdminCommissions />
      <Toaster />
    </MemoryRouter>,
  );

describe('AdminCommissions', () => {
  beforeEach(() => {
    createCommissionSettings.mockReset();
    refundReservation.mockReset();
    createCommissionSettings.mockResolvedValue({});
    refundReservation.mockResolvedValue({});
    serve([commission()]);
    getCommissionSettings.mockResolvedValue({
      id: 's1',
      commission_rate: 0.15,
      fixed_fee: 0,
      description: 'Taux initial',
      is_active: true,
      created_at: '2031-01-01T00:00:00.000Z',
    });
    commissionSettingsHistory.mockResolvedValue([]);
  });

  it('permet de ne changer que le frais fixe', async () => {
    renderPage();
    await screen.findByLabelText('Frais fixe (€)');

    // Le champ taux vide donnait `parseFloat('') === NaN` : le clic ne faisait
    // rien, sans le moindre message.
    await userEvent.type(screen.getByLabelText('Frais fixe (€)'), '1.5');
    await userEvent.type(screen.getByLabelText('Justification'), 'Ajout d’un frais fixe');
    await userEvent.click(screen.getByRole('button', { name: /Publier une nouvelle version/i }));

    expect(createCommissionSettings).toHaveBeenCalledWith({
      commission_rate: 0.15,
      fixed_fee: 1.5,
      description: 'Ajout d’un frais fixe',
    });
  });

  it('lot U : l’historique des taux qui échoue le dit et se recharge', async () => {
    commissionSettingsHistory.mockRejectedValueOnce(new Error('réseau'));
    commissionSettingsHistory.mockResolvedValueOnce([
      { id: 's1', commission_rate: 0.15, fixed_fee: 0, description: 'Taux initial', is_active: true, created_at: '2031-01-01T00:00:00.000Z' },
    ]);
    renderPage();
    expect(await screen.findByText('Historique des taux indisponible')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByText('Historique des taux')).toBeInTheDocument();
    expect(screen.queryByText('Historique des taux indisponible')).not.toBeInTheDocument();
  });

  it('refuse un taux hors bornes en le disant', async () => {
    renderPage();
    await screen.findByLabelText('Nouveau taux (%)');

    await userEvent.type(screen.getByLabelText('Nouveau taux (%)'), '150');
    await userEvent.type(screen.getByLabelText('Justification'), 'Tentative hors bornes');
    await userEvent.click(screen.getByRole('button', { name: /Publier une nouvelle version/i }));

    expect(createCommissionSettings).not.toHaveBeenCalled();
    expect(await screen.findByText('Taux invalide')).toBeInTheDocument();
  });

  it('exige une justification du changement de taux', async () => {
    renderPage();
    await screen.findByLabelText('Nouveau taux (%)');

    await userEvent.type(screen.getByLabelText('Nouveau taux (%)'), '12');
    await userEvent.click(screen.getByRole('button', { name: /Publier une nouvelle version/i }));

    expect(createCommissionSettings).not.toHaveBeenCalled();
    expect(await screen.findByText('Justification requise')).toBeInTheDocument();
  });

  it('exige un motif avant de rembourser, puis le transmet', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Rembourser' }));

    // Le remboursement partait auparavant en un clic, sans confirmation.
    expect(
      await screen.findByText(/ne peut pas être annulé depuis l'application/i),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Confirmer le remboursement/i }));
    expect(refundReservation).not.toHaveBeenCalled();

    await userEvent.type(screen.getByLabelText('Motif'), 'Incident constaté');
    await userEvent.click(screen.getByRole('button', { name: /Confirmer le remboursement/i }));
    expect(refundReservation).toHaveBeenCalledWith(
      '1c1726cf-0000-4000-8000-000000000001',
      'Incident constaté',
    );
  });

  it('lot U : annonce le reste payé, pas le montant initial, et ne rembourse pas une période de pass', async () => {
    // Remboursement partiel antérieur : 10 € payés, 6 € encore acquis (1,20 + 4,80).
    serve([
      commission({ platform_amount: 1.2, owner_payout_amount: 4.8 }),
      commission({ id: 'c2', reservations: { total_amount: 25, pass_id: 'p1', concierge_services: { name: 'Pass B' } } as CommissionDTO['reservations'] }),
    ]);
    renderPage();
    const buttons = await screen.findAllByRole('button', { name: 'Rembourser' });
    expect(buttons).toHaveLength(1);
    await userEvent.click(buttons[0]);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(/Ce qui reste payé sur la réservation — 6,00\s€/);
    expect(dialog).not.toHaveTextContent(/10,00\s€/);
  });

  it('garde la saisie du taux quand le serveur refuse la nouvelle version (Lot O)', async () => {
    createCommissionSettings.mockRejectedValueOnce(new ApiError(400, 'Taux refusé'));
    renderPage();
    await screen.findByLabelText('Nouveau taux (%)');

    await userEvent.type(screen.getByLabelText('Nouveau taux (%)'), '12');
    await userEvent.type(screen.getByLabelText('Justification'), 'Baisse de printemps');
    await userEvent.click(screen.getByRole('button', { name: /Publier une nouvelle version/i }));

    await waitFor(() => expect(createCommissionSettings).toHaveBeenCalled());
    expect(await screen.findByText('Taux refusé')).toBeInTheDocument();
    expect(screen.getByLabelText('Nouveau taux (%)')).toHaveValue(12);
    expect(screen.getByLabelText('Justification')).toHaveValue('Baisse de printemps');
  });

  it('laisse la boîte de remboursement ouverte, motif gardé, après un refus (Lot O)', async () => {
    refundReservation.mockRejectedValueOnce(new ApiError(409, 'Remboursement déjà en cours'));
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Rembourser' }));
    await userEvent.type(await screen.findByLabelText('Motif'), 'Incident constaté');
    await userEvent.click(screen.getByRole('button', { name: /Confirmer le remboursement/i }));

    expect(await screen.findByText('Remboursement déjà en cours')).toBeInTheDocument();
    expect(screen.getByLabelText('Motif')).toHaveValue('Incident constaté');
  });

  it('ne propose plus de marquer une commission payée hors des lots', async () => {
    serve([commission({ payout_reference: 'PO-ABCD1234' })]);
    renderPage();
    await screen.findByText('Alice Propriétaire');

    expect(screen.queryByRole('button', { name: /Marquer comme payé/i })).not.toBeInTheDocument();
    expect(screen.getByText('Lot PO-ABCD1234')).toBeInTheDocument();
  });

  it('exclut les commissions remboursées de la recette plateforme', async () => {
    serve([
      commission({ id: 'c1', platform_amount: 2 }),
      commission({ id: 'c2', platform_amount: 5, status: 'refunded' }),
    ]);
    renderPage();

    const card = (await screen.findByText('Recette plateforme')).closest('.rounded-lg')!;
    expect(within(card as HTMLElement).getByText(/2,00/)).toBeInTheDocument();
    expect(await screen.findByText(/1 commission remboursée exclue/)).toBeInTheDocument();
  });

  it('distingue un échec de chargement d’une liste vide', async () => {
    adminCommissions.mockRejectedValue(new ApiError(503, 'Service indisponible'));
    renderPage();

    expect(await screen.findByText('Service indisponible')).toBeInTheDocument();
    expect(screen.queryByText(/Aucune commission enregistrée/)).not.toBeInTheDocument();
  });
});
