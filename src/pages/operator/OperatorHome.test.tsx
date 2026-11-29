import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { MyOrganizationDTO, OperatorOverviewDTO } from '@/lib/apiTypes';
import { ApiError } from '@/lib/api';
import OperatorHome from './OperatorHome';

const listMyOrganizations = vi.fn();
const getOperatorOverview = vi.fn();
const listOperatorSites = vi.fn();

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'u1', email: 'h@example.com', role: 'owner' }, userRole: 'owner', loading: false, signOut: vi.fn() }),
}));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    api: {
      listMyOrganizations: (...a: unknown[]) => listMyOrganizations(...a),
      getOperatorOverview: (...a: unknown[]) => getOperatorOverview(...a),
      listOperatorSites: (...a: unknown[]) => listOperatorSites(...a),
    },
  };
});

const org: MyOrganizationDTO = {
  id: 'o1', name: 'Parkings Lyon', type: 'operator', siret: null, vat_number: null, billing_email: null,
  status: 'active', created_at: '2026-11-01T00:00:00.000Z', updated_at: '2026-11-01T00:00:00.000Z', role: 'owner',
};
const overview: OperatorOverviewDTO = {
  organization: org, site_count: 1, capacity: 12, occupied: 5, active_passes: 3, open_disputes: 1,
  revenue_days: 30, revenue_net: 120.5, revenue_gross: 145, payout_due: 60,
};

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/operator']}>
      <Routes>
        <Route path="/operator" element={<OperatorHome />} />
      </Routes>
    </MemoryRouter>,
  );

describe('OperatorHome', () => {
  beforeEach(() => {
    listMyOrganizations.mockReset().mockResolvedValue([org]);
    getOperatorOverview.mockReset().mockResolvedValue(overview);
    listOperatorSites.mockReset().mockResolvedValue({
      total: 1, limit: 20, offset: 0,
      sites: [{ id: 's1', name: 'Part-Dieu', address: '5 place', city: 'Lyon', capacity: 12, is_active: true, approval_status: 'approved', occupied: 5, active_passes: 3, revenue_net: 120.5 }],
    });
  });

  it('shows the consolidated indicators and the sites of the organisation', async () => {
    renderPage();
    expect(await screen.findByText('5 / 12')).toBeInTheDocument();
    expect(screen.getByText('Litiges ouverts').closest('div')!.parentElement).toHaveTextContent('1');
    expect(screen.getByText('Part-Dieu')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Détail' })).toHaveAttribute('href', '/operator/o1/sites/s1');
    expect(getOperatorOverview).toHaveBeenCalledWith('o1');
    expect(listOperatorSites).toHaveBeenCalledWith('o1', { limit: 20, offset: 0 });
  });

  it('explains the empty state when the user belongs to no operator organisation', async () => {
    listMyOrganizations.mockResolvedValue([{ ...org, type: 'employer' }]);
    renderPage();
    expect(await screen.findByText(/aucune organisation opérateur/)).toBeInTheDocument();
    expect(getOperatorOverview).not.toHaveBeenCalled();
  });

  it('shows the error with a retry', async () => {
    getOperatorOverview.mockRejectedValueOnce(new ApiError(500, 'Serveur indisponible'));
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('Serveur indisponible');
    await user.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByText('5 / 12')).toBeInTheDocument();
  });
});
