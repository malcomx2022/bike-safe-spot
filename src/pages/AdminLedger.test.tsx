import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { LedgerDTO } from '@/lib/apiTypes';
import { ApiError } from '@/lib/api';
import AdminLedger from './AdminLedger';

const adminLedger = vi.fn();
const exportLedgerCsv = vi.fn();
const saveBlob = vi.fn();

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
    saveBlob: (...a: unknown[]) => saveBlob(...a),
    api: {
      adminLedger: (...a: unknown[]) => adminLedger(...a),
      exportLedgerCsv: (...a: unknown[]) => exportLedgerCsv(...a),
    },
  };
});

const entry = (id: string) => ({
  id,
  occurred_at: '2026-08-01T10:00:00.000Z',
  entry_type: 'payment',
  account: 'gmv',
  amount: 1234.5,
  reference: 'RES-abcd1234',
  description: 'Encaissement réservation',
  reservation_id: null,
  payout_id: null,
});

const ledger = (over: Partial<LedgerDTO> = {}): LedgerDTO => ({
  entries: [entry('e1')],
  total: 5278,
  limit: 100,
  offset: 0,
  balances: { gmv: 5202, platform_commission: 780, owner_payable: 3000, owner_paid: 1422, refund: 0, cancellation_fee: 0 },
  balances_scope: 'all',
  reconciled: true,
  net_in: 5202,
  accounted: 5202,
  reconciliation_scope: 'all',
  ...over,
});

const renderPage = () =>
  render(
    <MemoryRouter>
      <AdminLedger />
    </MemoryRouter>,
  );

describe('AdminLedger', () => {
  beforeEach(() => {
    adminLedger.mockReset();
    exportLedgerCsv.mockReset();
    saveBlob.mockReset();
    adminLedger.mockResolvedValue(ledger());
    exportLedgerCsv.mockResolvedValue(new Blob(['csv']));
  });

  it('pagine au-delà de la première tranche', async () => {
    renderPage();
    // 5278 écritures par pages de 100 : la page n'exposait pas `offset`, tout
    // au-delà des 200 dernières était inatteignable.
    expect(await screen.findByText('Écritures 1 à 100 sur 5278')).toBeInTheDocument();
    expect(screen.getByText('Page 1 sur 53')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Page précédente' })).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: 'Page suivante' }));
    await waitFor(() =>
      expect(adminLedger).toHaveBeenCalledWith(expect.objectContaining({ offset: 100, limit: 100 })),
    );
  });

  it('filtre par compte au clic sur une tuile, et revient en première page', async () => {
    renderPage();
    await screen.findByText('Page 1 sur 53');
    await userEvent.click(screen.getByRole('button', { name: 'Page suivante' }));
    await waitFor(() => expect(adminLedger).toHaveBeenCalledWith(expect.objectContaining({ offset: 100 })));

    // Six tuiles de compte étaient affichées sans être cliquables.
    await userEvent.click(screen.getByRole('button', { name: /Remboursé/ }));
    await waitFor(() =>
      expect(adminLedger).toHaveBeenCalledWith(
        expect.objectContaining({ account: 'refund', offset: 0 }),
      ),
    );
  });

  it('transmet une date de fin inclusive', async () => {
    renderPage();
    await screen.findByLabelText('Au');

    await userEvent.type(screen.getByLabelText('Au'), '2026-08-31');
    await waitFor(() =>
      expect(adminLedger).toHaveBeenCalledWith(
        expect.objectContaining({ to: '2026-08-31T23:59:59.999Z' }),
      ),
    );
  });

  it('annonce le périmètre des soldes et de la réconciliation', async () => {
    adminLedger.mockResolvedValue(ledger({ balances_scope: 'filtered', reconciliation_scope: 'all' }));
    renderPage();

    expect(await screen.findByText(/Soldes calculés sur le filtre affiché/)).toBeInTheDocument();
    // Le bandeau porte sur tout le journal : sans cette mention on le lisait
    // comme s'il suivait le filtre juste en dessous.
    expect(
      screen.getByText(/Sur l'ensemble du journal, tous types et comptes confondus/),
    ).toBeInTheDocument();
  });

  it('reprend les filtres affichés dans l’export CSV', async () => {
    renderPage();
    await screen.findByLabelText('Du');
    await userEvent.type(screen.getByLabelText('Du'), '2026-08-01');
    await userEvent.click(await screen.findByRole('button', { name: /Exporter CSV/i }));

    expect(exportLedgerCsv).toHaveBeenCalledWith(
      expect.objectContaining({ from: '2026-08-01' }),
    );
    expect(saveBlob).toHaveBeenCalledWith(expect.anything(), 'grand-livre.csv');
  });

  it('affiche une erreur exploitable plutôt qu’une page blanche', async () => {
    adminLedger.mockRejectedValue(new ApiError(503, 'Service indisponible'));
    renderPage();

    expect(await screen.findByText('Service indisponible')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Réessayer/i })).toBeInTheDocument();
  });

  it('formate les montants en français', async () => {
    renderPage();
    // `eur()` rendait « 1234.50 € », sans séparateur de milliers.
    expect(await screen.findByText(/^1\s?234,50\s?€$/)).toBeInTheDocument();
  });
});
