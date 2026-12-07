import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { StripeReconciliationDTO } from '@/lib/apiTypes';
import { ApiError } from '@/lib/api';
import StripeReconciliationCard from './StripeReconciliationCard';

const reconcileStripe = vi.fn();
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, api: { reconcileStripe: (...a: unknown[]) => reconcileStripe(...a) } };
});

const result = (over: Partial<StripeReconciliationDTO> = {}): StripeReconciliationDTO => ({
  mode: 'stripe',
  from: '2026-11-01T00:00:00.000Z',
  to: '2026-12-01T00:00:00.000Z',
  checked: { payments: 3, overstays: 1, penalties: 0, passes: 0, transfers: 2 },
  discrepancies: [],
  truncated: false,
  ...over,
});

const launch = async () => {
  await userEvent.setup().click(screen.getByRole('button', { name: 'Lancer le rapprochement' }));
};

describe('StripeReconciliationCard', () => {
  beforeEach(() => reconcileStripe.mockReset());

  it('ne lance rien avant le clic, puis reprend la période filtrée', async () => {
    reconcileStripe.mockResolvedValue(result());
    render(<StripeReconciliationCard from="2026-11-01" to="2026-11-30T23:59:59.999Z" />);
    expect(reconcileStripe).not.toHaveBeenCalled();
    await launch();
    expect(reconcileStripe).toHaveBeenCalledWith({ from: '2026-11-01', to: '2026-11-30T23:59:59.999Z' });
    expect(await screen.findByText('Aucun écart avec Stripe')).toBeInTheDocument();
    expect(screen.getByText(/6 objet\(s\) vérifié\(s\) du 01\/11\/2026 au 01\/12\/2026/)).toBeInTheDocument();
  });

  it('liste les écarts, signale une fenêtre tronquée', async () => {
    reconcileStripe.mockResolvedValue(
      result({
        truncated: true,
        discrepancies: [
          {
            kind: 'refund',
            target_type: 'reservation',
            target_id: 'abcdef12-0000',
            stripe_id: 'pi_123',
            expected: 0,
            actual: 1,
            message: 'Stripe a remboursé plus que le grand-livre ne le dit',
          },
          {
            kind: 'missing',
            target_type: 'payout',
            target_id: '99887766-0000',
            stripe_id: 'tr_gone',
            expected: 12,
            actual: null,
            message: 'Transfert introuvable chez Stripe',
          },
        ],
      }),
    );
    render(<StripeReconciliationCard />);
    await launch();
    expect(await screen.findByText('2 écart(s) avec Stripe')).toBeInTheDocument();
    expect(screen.getByText('Remboursement')).toBeInTheDocument();
    expect(screen.getByText('pi_123')).toBeInTheDocument();
    expect(screen.getByText('abcdef12')).toBeInTheDocument();
    expect(screen.getByText('Transfert introuvable chez Stripe')).toBeInTheDocument();
    expect(screen.getByText('—')).toBeInTheDocument();
    expect(screen.getByText(/Période trop chargée/)).toBeInTheDocument();
  });

  it('dit qu’il n’y a rien à rapprocher en paiement simulé, et affiche une erreur', async () => {
    reconcileStripe.mockResolvedValueOnce(result({ mode: 'mock' }));
    render(<StripeReconciliationCard />);
    await launch();
    expect(await screen.findByText(/aucune clé Stripe configurée/)).toBeInTheDocument();

    reconcileStripe.mockRejectedValueOnce(new ApiError(400, 'Dates invalides'));
    await launch();
    expect(await screen.findByRole('alert')).toHaveTextContent('Dates invalides');
  });
});
