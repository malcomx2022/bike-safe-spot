import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { ConciergeDTO } from '@/lib/apiTypes';
import OwnerConcierges from './OwnerConcierges';

const listMyConcierges = vi.fn();
const resubmitConcierge = vi.fn();
const updateConcierge = vi.fn();

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'o1', email: 'owner@example.com', role: 'owner' },
    userRole: 'owner',
    loading: false,
    signOut: vi.fn(),
  }),
}));
vi.mock('@/hooks/useApprovalStream', () => ({ useApprovalStream: () => {} }));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    assetUrl: (p: string) => p,
    api: {
      listMyConcierges: (...a: unknown[]) => listMyConcierges(...a),
      resubmitConcierge: (...a: unknown[]) => resubmitConcierge(...a),
      updateConcierge: (...a: unknown[]) => updateConcierge(...a),
    },
  };
});

const concierge = (over: Partial<ConciergeDTO> = {}): ConciergeDTO =>
  ({
    id: 'cs1',
    name: 'Conciergerie A',
    address: '1 rue A',
    city: 'Lyon',
    postal_code: '69001',
    capacity: 5,
    hourly_rate: 3,
    daily_rate: 20,
    is_active: true,
    approval_status: 'approved',
    rejection_reason: null,
    images: [],
    amenities: [],
    ...over,
  }) as ConciergeDTO;

const renderPage = () =>
  render(
    <MemoryRouter>
      <OwnerConcierges />
    </MemoryRouter>,
  );

describe('OwnerConcierges', () => {
  it('does not call a concierge awaiting validation "online"', async () => {
    listMyConcierges.mockResolvedValue([concierge({ approval_status: 'pending' })]);
    renderPage();

    expect(await screen.findByText('En attente de validation')).toBeInTheDocument();
    expect(screen.queryByText('En ligne')).not.toBeInTheDocument();
    expect(screen.getByText(/Invisible des cyclistes/)).toBeInTheDocument();
  });

  it('shows why a concierge was rejected and lets the owner resubmit it', async () => {
    listMyConcierges.mockResolvedValue([
      concierge({ approval_status: 'rejected', rejection_reason: 'Photos illisibles' }),
    ]);
    resubmitConcierge.mockResolvedValue(concierge({ approval_status: 'pending' }));
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText('Refusée')).toBeInTheDocument();
    expect(screen.getByText('Photos illisibles')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Soumettre à nouveau/ }));
    expect(resubmitConcierge).toHaveBeenCalledWith('cs1');
  });

  it('distinguishes an approved concierge the owner disabled', async () => {
    listMyConcierges.mockResolvedValue([concierge({ is_active: false })]);
    renderPage();

    expect(await screen.findByText('Désactivée')).toBeInTheDocument();
  });

  it('names the activation toggle instead of leaving an icon-only button', async () => {
    listMyConcierges.mockResolvedValue([concierge()]);
    renderPage();

    expect(await screen.findByRole('button', { name: 'Désactiver Conciergerie A' })).toBeInTheDocument();
  });

  it('asks for confirmation before pulling a concierge out of search results', async () => {
    listMyConcierges.mockResolvedValue([concierge()]);
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Désactiver Conciergerie A' }));
    expect(await screen.findByText('Désactiver cette conciergerie ?')).toBeInTheDocument();
    expect(updateConcierge).not.toHaveBeenCalled();
  });
});
