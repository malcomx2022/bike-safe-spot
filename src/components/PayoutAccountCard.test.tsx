import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '@/lib/api';
import PayoutAccountCard from './PayoutAccountCard';

const payoutConnectStatus = vi.fn();
const payoutConnect = vi.fn();
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    api: {
      payoutConnectStatus: () => payoutConnectStatus(),
      payoutConnect: () => payoutConnect(),
    },
  };
});

describe('PayoutAccountCard', () => {
  it('ne propose pas de configurer un compte dont l’état est inconnu (Lot H)', async () => {
    payoutConnectStatus.mockRejectedValueOnce(new ApiError(503, 'Service indisponible'));
    payoutConnectStatus.mockResolvedValue({ mock: false, configured: true, payouts_enabled: true });
    render(<PayoutAccountCard />);

    expect(await screen.findByText('Service indisponible')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Configurer les versements/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Réessayer/ }));
    expect(await screen.findByText('Votre compte Stripe est prêt à recevoir les reversements.')).toBeInTheDocument();
    expect(payoutConnect).not.toHaveBeenCalled();
  });
});
