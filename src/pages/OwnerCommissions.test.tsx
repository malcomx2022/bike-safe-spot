import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { CommissionDTO, OwnerCommissionsDTO, PayoutDTO } from '@/lib/apiTypes';
import { ApiError } from '@/lib/api';
import OwnerCommissions from './OwnerCommissions';

const myCommissions = vi.fn();
const listPayouts = vi.fn();
const exportCommissionsCsv = vi.fn();
const downloadPayoutBordereau = vi.fn();
const saveBlob = vi.fn();

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'o1', email: 'owner@example.com', role: 'owner' },
    userRole: 'owner',
    loading: false,
    signOut: vi.fn(),
  }),
}));
vi.mock('@/components/PayoutAccountCard', () => ({ default: () => <div /> }));
// Aucune pénalité par défaut : la carte hôte reste alors absente.
const listPenalties = vi.fn().mockResolvedValue({ penalties: [], total: 0, limit: 20, offset: 0, due_total: 0 });
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    saveBlob: (...a: unknown[]) => saveBlob(...a),
    api: {
      myCommissions: (...a: unknown[]) => myCommissions(...a),
      listPayouts: (...a: unknown[]) => listPayouts(...a),
      listPenalties: (...a: unknown[]) => listPenalties(...a),
      exportCommissionsCsv: (...a: unknown[]) => exportCommissionsCsv(...a),
      downloadPayoutBordereau: (...a: unknown[]) => downloadPayoutBordereau(...a),
    },
  };
});

const commission = (over: Partial<CommissionDTO> = {}): CommissionDTO => ({
  id: 'k1',
  reservation_id: 'r1234567-89ab-cdef',
  owner_id: 'o1',
  commission_amount: 0.6,
  platform_amount: 0.6,
  owner_payout_amount: 3.4,
  commission_rate: 0.15,
  fixed_fee: 0,
  status: 'paid',
  paid_at: '2026-08-20T17:02:45.000Z',
  payout_id: 'p1',
  created_at: '2026-08-18T09:00:00.000Z',
  reservations: {
    id: 'r1',
    cyclist_id: 'c1',
    concierge_id: 'cc1',
    start_date: '2026-08-19T10:00:00.000Z',
    end_date: '2026-08-19T12:00:00.000Z',
    total_amount: 4,
    status: 'completed',
    payment_status: 'paid',
    payment_intent_id: null,
    special_requests: null,
    created_at: '2026-08-18T09:00:00.000Z',
    updated_at: '2026-08-18T09:00:00.000Z',
    concierge_services: {
      id: 'cc1',
      owner_id: 'o1',
      name: 'Abri Part-Dieu',
      description: null,
      address: '1 place',
      city: 'Lyon',
      postal_code: '69003',
      latitude: null,
      longitude: null,
      hourly_rate: 2,
      daily_rate: 15,
      weekly_rate: null,
      monthly_rate: null,
      cancellation_cutoff_hours: 24,
      cancellation_fee_rate: 0.2,
      capacity: 10,
      available_capacity: 10,
      amenities: [],
      images: [],
      is_active: true,
      approval_status: 'approved',
      approved_at: null,
      approved_by: null,
      rejection_reason: null,
      created_at: '2026-08-01T10:00:00.000Z',
      updated_at: '2026-08-01T10:00:00.000Z',
    },
  },
  payout_reference: 'PO-EAC864D7',
  ...over,
});

const payload = (over: Partial<OwnerCommissionsDTO> = {}): OwnerCommissionsDTO => ({
  commissions: [commission()],
  total: 1,
  limit: 20,
  offset: 0,
  totals: { earned: 2.4, pending: 0, paid: 2.4, refunded: 6.8 },
  counts: { all: 3, pending: 0, paid: 1, refunded: 2 },
  ...over,
});

const payout = (over: Partial<PayoutDTO> = {}): PayoutDTO => ({
  id: 'p1',
  reference: 'PO-EAC864D7',
  owner_id: 'o1',
  amount: 9.2,
  commission_count: 3,
  status: 'paid',
  period_start: null,
  period_end: null,
  attempts: 1,
  failure_reason: null,
  processed_at: '2026-08-20T17:02:45.000Z',
  created_at: '2026-08-20T17:00:00.000Z',
  updated_at: '2026-08-20T17:02:45.000Z',
  ...over,
});

/** Forme paginée de `GET /payouts` (lot C). */
const payoutsPage = (payouts: unknown[], total = payouts.length) => ({
  payouts,
  total,
  limit: 10,
  offset: 0,
  due_total: 0,
  due_count: 0,
});

const renderPage = () =>
  render(
    <MemoryRouter>
      <OwnerCommissions />
    </MemoryRouter>,
  );

describe('OwnerCommissions', () => {
  beforeEach(() => {
    myCommissions.mockReset();
    listPayouts.mockReset();
    exportCommissionsCsv.mockReset();
    downloadPayoutBordereau.mockReset();
    saveBlob.mockReset();
    myCommissions.mockResolvedValue(payload());
    listPayouts.mockResolvedValue(payoutsPage([payout()]));
    exportCommissionsCsv.mockResolvedValue(new Blob(['csv']));
    downloadPayoutBordereau.mockResolvedValue(new Blob(['pdf']));
  });

  it('exclut les remboursements du revenu net et les montre à part', async () => {
    renderPage();
    // La page sommait toutes les commissions : elle affichait 9,20 € là où
    // /owner/stats annonçait 2,40 €, sans que les tuiles se recomposent.
    const net = (await screen.findByText('Revenus nets')).closest('div')!.parentElement!;
    expect(within(net).getByText(/^2,40/)).toBeInTheDocument();
    expect(within(net).getByText(/6,80\s?€ repris/)).toBeInTheDocument();

    const refunded = screen.getByRole('button', { name: /Remboursé/ });
    expect(within(refunded).getByText(/^6,80/)).toBeInTheDocument();
  });

  it('filtre par statut au clic sur une tuile', async () => {
    renderPage();
    await screen.findByText('Revenus nets');

    await userEvent.click(screen.getByRole('button', { name: /Remboursé/ }));
    await waitFor(() =>
      expect(myCommissions).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'refunded', offset: 0 }),
      ),
    );

    // Un second clic relâche le filtre.
    await userEvent.click(screen.getByRole('button', { name: /Remboursé/ }));
    await waitFor(() =>
      expect(myCommissions).toHaveBeenCalledWith(expect.objectContaining({ status: undefined })),
    );
  });

  it("ignore la réponse tardive d'un filtre déjà quitté (Lot O)", async () => {
    let resolveSlow: (v: OwnerCommissionsDTO) => void = () => {};
    myCommissions.mockImplementation((p: { status?: string }) =>
      p.status === 'refunded'
        ? new Promise<OwnerCommissionsDTO>((r) => { resolveSlow = r; })
        : Promise.resolve(payload()),
    );
    renderPage();
    await screen.findByText('Revenus nets');

    await userEvent.click(screen.getByRole('button', { name: /Remboursé/ }));
    await waitFor(() =>
      expect(myCommissions).toHaveBeenCalledWith(expect.objectContaining({ status: 'refunded' })),
    );
    // Retour à « tout » avant que la réponse filtrée n'arrive.
    await userEvent.click(screen.getByRole('button', { name: /Remboursé/ }));
    await waitFor(() => expect(myCommissions).toHaveBeenCalledTimes(3));

    resolveSlow(payload({ totals: { earned: 777, pending: 0, paid: 0, refunded: 0 } }));
    await new Promise((r) => setTimeout(r, 20));
    const net = screen.getByText('Revenus nets').closest('div')!.parentElement!;
    expect(within(net).getByText(/^2,40/)).toBeInTheDocument();
    expect(screen.queryByText(/^777,00/)).not.toBeInTheDocument();
  });

  it('affiche la conciergerie, les dates et le lot de versement', async () => {
    renderPage();
    // Ces informations étaient déjà dans la réponse : la ligne se résumait à un
    // identifiant de réservation tronqué.
    expect(await screen.findByText('Abri Part-Dieu')).toBeInTheDocument();
    expect(screen.getByText(/19\/08\/2026 10:00 → 19\/08\/2026 12:00/)).toBeInTheDocument();
    expect(screen.getByText(/lot PO-EAC864D7/)).toBeInTheDocument();
  });

  it('n’annonce pas « versé » sur une commission remboursée', async () => {
    myCommissions.mockResolvedValue(
      payload({ commissions: [commission({ status: 'refunded' })] }),
    );
    renderPage();

    // `paid_at` reste renseigné après un remboursement : la page affichait
    // « Payé le … » sur de l'argent repris.
    expect(await screen.findByText('Remboursée')).toBeInTheDocument();
    expect(screen.queryByText(/Versé le/)).not.toBeInTheDocument();
    expect(screen.getByText(/ne vous est pas due/)).toBeInTheDocument();
  });

  it('traduit un statut que la page ne libellait pas', async () => {
    myCommissions.mockResolvedValue(
      payload({ commissions: [commission({ status: 'refunded' })] }),
    );
    renderPage();
    // Le libellé manquait : le badge affichait « refunded », en anglais.
    expect(await screen.findByText('Remboursée')).toBeInTheDocument();
    expect(screen.queryByText('refunded')).not.toBeInTheDocument();
  });

  it('liste les reversements et propose le bordereau', async () => {
    renderPage();
    expect(await screen.findByText('PO-EAC864D7')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /Bordereau/ }));
    await waitFor(() => expect(downloadPayoutBordereau).toHaveBeenCalledWith('p1'));
    expect(saveBlob).toHaveBeenCalledWith(expect.anything(), 'bordereau-PO-EAC864D7.pdf');
  });

  it('affiche le motif d’un virement en échec', async () => {
    listPayouts.mockResolvedValue(
      payoutsPage([payout({ status: 'failed', failure_reason: 'Compte bancaire non vérifié', processed_at: null })]),
    );
    renderPage();
    // Un virement en échec n'était visible nulle part côté propriétaire.
    expect(await screen.findByText('Compte bancaire non vérifié')).toBeInTheDocument();
    expect(screen.getByText('Échec')).toBeInTheDocument();
  });

  it('transmet une date de fin inclusive et exporte avec les filtres', async () => {
    renderPage();
    await screen.findByLabelText('Au');
    await userEvent.type(screen.getByLabelText('Au'), '2026-08-31');
    await waitFor(() =>
      expect(myCommissions).toHaveBeenCalledWith(
        expect.objectContaining({ to: '2026-08-31T23:59:59.999Z' }),
      ),
    );

    await userEvent.click(screen.getByRole('button', { name: /Exporter CSV/i }));
    await waitFor(() =>
      expect(exportCommissionsCsv).toHaveBeenCalledWith(
        'owner',
        expect.objectContaining({ to: '2026-08-31T23:59:59.999Z' }),
      ),
    );
    expect(saveBlob).toHaveBeenCalledWith(expect.anything(), 'mes-revenus.csv');
  });

  it('affiche une erreur exploitable plutôt qu’un historique vide', async () => {
    myCommissions.mockRejectedValue(new ApiError(503, 'Service indisponible'));
    renderPage();

    // Le hook exposait l'erreur, la page ne la lisait pas : l'échec s'affichait
    // « Aucun paiement enregistré », totaux à zéro.
    expect(await screen.findByText('Service indisponible')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Réessayer/i })).toBeInTheDocument();
  });

  it('pagine au-delà de la première page', async () => {
    myCommissions.mockResolvedValue(payload({ total: 45 }));
    renderPage();
    expect(await screen.findByText('Page 1 sur 3')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Page suivante' }));
    await waitFor(() =>
      expect(myCommissions).toHaveBeenCalledWith(expect.objectContaining({ offset: 20 })),
    );
  });

  it('distingue un historique vide d’un filtre sans résultat', async () => {
    myCommissions.mockResolvedValue(payload({ commissions: [], total: 0 }));
    renderPage();
    expect(await screen.findByText(/Aucun revenu enregistré/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /En attente de versement/ }));
    expect(await screen.findByText(/Aucune ligne ne correspond à ces filtres/)).toBeInTheDocument();
  });

  it('formate les montants en français', async () => {
    myCommissions.mockResolvedValue(
      payload({ totals: { earned: 1234.5, pending: 0, paid: 1234.5, refunded: 0 } }),
    );
    renderPage();
    // `toFixed(2)` rendait « 1234.50 € », sans séparateur de milliers.
    expect((await screen.findAllByText(/^1\s?234,50\s?€$/)).length).toBeGreaterThan(0);
  });

  it('pagine ses reversements sans recharger les commissions (lot C)', async () => {
    listPayouts.mockResolvedValue(payoutsPage([payout()], 25));
    renderPage();
    expect(await screen.findByText('PO-EAC864D7')).toBeInTheDocument();
    expect(listPayouts).toHaveBeenCalledWith('owner', { limit: 10, offset: 0 });
    const commissionCalls = myCommissions.mock.calls.length;
    const pager = screen.getByText('Page 1 sur 3');
    await userEvent.click(within(pager.parentElement as HTMLElement).getByRole('button', { name: 'Page suivante' }));
    await waitFor(() => expect(listPayouts).toHaveBeenCalledWith('owner', { limit: 10, offset: 10 }));
    expect(myCommissions.mock.calls.length).toBe(commissionCalls);
  });

  it('signale un échec de chargement des reversements et propose de réessayer (lot C)', async () => {
    listPayouts
      .mockRejectedValueOnce(new ApiError(503, 'Reversements indisponibles'))
      .mockResolvedValueOnce(payoutsPage([payout()]));
    renderPage();
    expect(await screen.findByText('Reversements indisponibles')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByText('PO-EAC864D7')).toBeInTheDocument();
  });
});
