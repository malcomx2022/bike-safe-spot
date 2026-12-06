import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '@/lib/api';
import CapacityBlocks from './CapacityBlocks';

const listBlocks = vi.fn();
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    api: {
      listBlocks: (...a: unknown[]) => listBlocks(...a),
      createBlock: vi.fn(),
      deleteBlock: vi.fn(),
    },
  };
});

describe('CapacityBlocks', () => {
  it('ne confond pas un échec de chargement avec « aucun blocage » (Lot H)', async () => {
    // Lu « Aucun blocage », l'échec poussait l'hôte à redéclarer des blocages déjà posés.
    listBlocks.mockRejectedValueOnce(new ApiError(503, 'Service indisponible'));
    listBlocks.mockResolvedValue([
      { id: 'b1', start_date: '2030-06-20T08:00:00.000Z', end_date: '2030-06-20T18:00:00.000Z', spots: 2, reason: 'Travaux' },
    ]);
    render(<CapacityBlocks conciergeId="cs1" capacity={5} />);

    expect(await screen.findByText('Service indisponible')).toBeInTheDocument();
    expect(screen.queryByText('Aucun blocage.')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Réessayer/ }));
    expect(await screen.findByText(/Travaux/)).toBeInTheDocument();
    expect(listBlocks).toHaveBeenCalledWith('cs1');
  });
});
