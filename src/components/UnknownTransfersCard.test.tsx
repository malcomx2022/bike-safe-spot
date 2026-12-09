import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '@/lib/api';
import UnknownTransfersCard from './UnknownTransfersCard';

const listUnknownTransfers = vi.fn();
const acknowledgeUnknownTransfer = vi.fn();
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    api: {
      listUnknownTransfers: () => listUnknownTransfers(),
      acknowledgeUnknownTransfer: (...a: unknown[]) => acknowledgeUnknownTransfer(...a),
    },
  };
});

const transfer = { id: 'tr_lost', payout_ref: 'PAY-PERDU', amount: 12.34, created_at: '2026-12-01T10:00:00.000Z' };

beforeEach(() => {
  listUnknownTransfers.mockReset();
  acknowledgeUnknownTransfer.mockReset();
});

describe('UnknownTransfersCard (Lot AB)', () => {
  it('n’affiche rien sans virement inconnu', async () => {
    listUnknownTransfers.mockResolvedValue({ transfers: [] });
    const { container } = render(<UnknownTransfersCard />);
    await vi.waitFor(() => expect(listUnknownTransfers).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('vérification impossible : erreur et « Réessayer », jamais un silence', async () => {
    listUnknownTransfers.mockRejectedValueOnce(new ApiError(502, 'Stripe ne répond pas : virements non vérifiés'));
    listUnknownTransfers.mockResolvedValue({ transfers: [transfer] });
    render(<UnknownTransfersCard />);
    expect(await screen.findByText('Stripe ne répond pas : virements non vérifiés')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByText(/Versements suspendus/)).toBeInTheDocument();
  });

  it('reconnaît un virement avec une note ; un échec garde la note', async () => {
    listUnknownTransfers.mockResolvedValue({ transfers: [transfer] });
    acknowledgeUnknownTransfer.mockRejectedValueOnce(new ApiError(404, 'Aucun virement inconnu avec cet identifiant'));
    acknowledgeUnknownTransfer.mockResolvedValue({ ok: true, remaining: 0 });
    render(<UnknownTransfersCard />);

    const button = await screen.findByRole('button', { name: 'Reconnaître le virement tr_lost' });
    expect(button).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Note de rapprochement'), 'Commissions vérifiées');
    await userEvent.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent('Aucun virement inconnu avec cet identifiant');
    expect(screen.getByLabelText('Note de rapprochement')).toHaveValue('Commissions vérifiées');

    await userEvent.click(screen.getByRole('button', { name: 'Reconnaître le virement tr_lost' }));
    expect(acknowledgeUnknownTransfer).toHaveBeenLastCalledWith('tr_lost', 'Commissions vérifiées');
    await vi.waitFor(() => expect(screen.queryByText(/Versements suspendus/)).not.toBeInTheDocument());
  });
});
