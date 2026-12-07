import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PayoutBatches from './PayoutBatches';

const listPayouts = vi.fn();
const processPayout = vi.fn();
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    api: {
      listPayouts: (...a: unknown[]) => listPayouts(...a),
      processPayout: (...a: unknown[]) => processPayout(...a),
    },
  };
});

const payout = (id: string) => ({
  id,
  reference: `PO-${id.toUpperCase()}`,
  owner_id: 'o1',
  amount: 10,
  commission_count: 1,
  status: 'pending',
  period_start: null,
  period_end: null,
  attempts: 0,
  failure_reason: null,
  processed_at: null,
  created_at: '2031-01-02T09:00:00.000Z',
  owner_profile: { full_name: 'Alice', email: 'alice@example.com' },
});

describe('PayoutBatches (lot C)', () => {
  beforeEach(() => {
    listPayouts.mockReset();
    processPayout.mockReset();
  });

  it('affiche le reste à verser calculé par le serveur et pagine les lots', async () => {
    listPayouts.mockResolvedValue({
      payouts: [payout('a1')],
      total: 45,
      limit: 20,
      offset: 0,
      // Tous les lots dus, pas seulement celui de la page.
      due_total: 450,
      due_count: 45,
    });
    render(<PayoutBatches />);
    expect(await screen.findByText('PO-A1')).toBeInTheDocument();
    expect(listPayouts).toHaveBeenCalledWith('admin', { limit: 20, offset: 0 });
    expect(screen.getByText(/Reste à verser/).textContent).toMatch(/450,00/);
    expect(screen.getByText('Page 1 sur 3')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Page suivante' }));
    await waitFor(() => expect(listPayouts).toHaveBeenLastCalledWith('admin', { limit: 20, offset: 20 }));
  });

  it('ignore une page arrivée après la suivante', async () => {
    let releaseFirst!: (v: unknown) => void;
    listPayouts
      .mockResolvedValueOnce({ payouts: [payout('p0')], total: 45, limit: 20, offset: 0, due_total: 0, due_count: 0 })
      .mockImplementationOnce(() => new Promise((r) => (releaseFirst = r)))
      .mockResolvedValueOnce({ payouts: [payout('p2')], total: 45, limit: 20, offset: 40, due_total: 0, due_count: 0 });
    render(<PayoutBatches />);
    await screen.findByText('PO-P0');
    await userEvent.click(screen.getByRole('button', { name: 'Page suivante' }));
    await userEvent.click(screen.getByRole('button', { name: 'Page suivante' }));
    expect(await screen.findByText('PO-P2')).toBeInTheDocument();
    releaseFirst({ payouts: [payout('p1')], total: 45, limit: 20, offset: 20, due_total: 0, due_count: 0 });
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByText('PO-P1')).toBeNull();
    expect(screen.getByText('PO-P2')).toBeInTheDocument();
  });

  it('lot Q : un virement au résultat inconnu montre la raison et se vérifie, sans annulation', async () => {
    const inFlight = {
      ...payout('q1'),
      status: 'processing',
      attempts: 1,
      failure_reason: 'Résultat du virement Stripe inconnu (coupure ou erreur de Stripe)',
    };
    listPayouts.mockResolvedValue({ payouts: [inFlight], total: 1, limit: 20, offset: 0, due_total: 10, due_count: 1 });
    processPayout.mockResolvedValue({ ...inFlight, status: 'paid', failure_reason: null });
    render(<PayoutBatches />);

    expect(await screen.findByText(/Résultat du virement Stripe inconnu/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Annuler/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /Vérifier le virement/ }));
    await waitFor(() => expect(processPayout).toHaveBeenCalledWith('q1'));
  });
});
