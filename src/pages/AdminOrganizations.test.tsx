import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { AdminOrganizationDTO } from '@/lib/apiTypes';
import { ApiError } from '@/lib/api';
import AdminOrganizations from './AdminOrganizations';

const listOrganizations = vi.fn();
const setOrganizationStatus = vi.fn();
const authState = vi.hoisted(() => ({ role: 'admin' }));

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'a1', email: 'admin@example.com', role: authState.role },
    userRole: authState.role,
    loading: false,
    signOut: vi.fn(),
  }),
}));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    api: {
      listOrganizations: (...a: unknown[]) => listOrganizations(...a),
      setOrganizationStatus: (...a: unknown[]) => setOrganizationStatus(...a),
    },
  };
});

const org = (over: Partial<AdminOrganizationDTO> = {}): AdminOrganizationDTO => ({
  id: 'o1',
  name: 'Parkings Lyon',
  type: 'operator',
  siret: '12345678900012',
  vat_number: null,
  billing_email: 'compta@parkings.fr',
  status: 'pending',
  created_at: '2026-11-20T09:30:00.000Z',
  updated_at: '2026-11-20T09:30:00.000Z',
  member_count: 1,
  site_count: 3,
  ...over,
});

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/admin/organizations']}>
      <Routes>
        <Route path="/admin/organizations" element={<AdminOrganizations />} />
        <Route path="/" element={<p>Accueil</p>} />
      </Routes>
    </MemoryRouter>,
  );

describe('AdminOrganizations', () => {
  beforeEach(() => {
    authState.role = 'admin';
    listOrganizations.mockReset().mockResolvedValue([org()]);
    setOrganizationStatus.mockReset();
  });

  it('opens on the validation queue (pending organisations)', async () => {
    renderPage();
    expect(await screen.findByText('Parkings Lyon')).toBeInTheDocument();
    expect(listOrganizations).toHaveBeenCalledWith('pending');
    expect(screen.getByText(/3 sites/)).toBeInTheDocument();
  });

  it('validates an organisation, which then leaves the pending queue', async () => {
    setOrganizationStatus.mockResolvedValue({ ...org(), status: 'active' });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Valider' }));
    expect(setOrganizationStatus).toHaveBeenCalledWith('o1', 'active');
    await waitFor(() => expect(screen.queryByText('Parkings Lyon')).not.toBeInTheDocument());
  });

  it('shows the error with a retry instead of an empty queue', async () => {
    listOrganizations.mockRejectedValueOnce(new ApiError(500, 'Serveur indisponible'));
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('Serveur indisponible');
    listOrganizations.mockResolvedValueOnce([]);
    await userEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByText('Aucune organisation en attente de validation.')).toBeInTheDocument();
  });

  it('redirects a non-admin', async () => {
    authState.role = 'owner';
    renderPage();
    expect(await screen.findByText('Accueil')).toBeInTheDocument();
    expect(listOrganizations).not.toHaveBeenCalled();
  });
});
