import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { EmployerLeadDTO } from '@/lib/apiTypes';
import { ApiError } from '@/lib/api';
import AdminLeads from './AdminLeads';

const listEmployerLeads = vi.fn();
const updateEmployerLeadStatus = vi.fn();
const exportEmployerLeadsCsv = vi.fn();
const saveBlob = vi.fn();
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
    saveBlob: (...a: unknown[]) => saveBlob(...a),
    api: {
      listEmployerLeads: (...a: unknown[]) => listEmployerLeads(...a),
      updateEmployerLeadStatus: (...a: unknown[]) => updateEmployerLeadStatus(...a),
      exportEmployerLeadsCsv: (...a: unknown[]) => exportEmployerLeadsCsv(...a),
    },
  };
});

const lead = (over: Partial<EmployerLeadDTO> = {}): EmployerLeadDTO => ({
  id: 'l1',
  company: 'Acme Lyon',
  siret: '12345678900012',
  contact_name: 'Camille Martin',
  email: 'camille@acme.fr',
  phone: null,
  employees: 120,
  sites: 'Part-Dieu',
  message: 'Deux sites',
  status: 'new',
  source: 'landing',
  created_at: '2026-11-20T09:30:00.000Z',
  updated_at: '2026-11-20T09:30:00.000Z',
  ...over,
});

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/admin/leads']}>
      <Routes>
        <Route path="/admin/leads" element={<AdminLeads />} />
        <Route path="/" element={<p>Accueil</p>} />
      </Routes>
    </MemoryRouter>,
  );

describe('AdminLeads', () => {
  beforeEach(() => {
    authState.role = 'admin';
    listEmployerLeads.mockReset().mockResolvedValue([lead()]);
    updateEmployerLeadStatus.mockReset();
    exportEmployerLeadsCsv.mockReset().mockResolvedValue(new Blob(['csv']));
    saveBlob.mockReset();
  });

  it('liste les prospects avec leurs coordonnées', async () => {
    renderPage();
    expect(await screen.findByText('Acme Lyon')).toBeInTheDocument();
    expect(screen.getByText('camille@acme.fr')).toHaveAttribute('href', 'mailto:camille@acme.fr');
    expect(screen.getByText(/120 salariés · Part-Dieu/)).toBeInTheDocument();
    expect(
      screen.getByText(/Reçu le 20\/11\/2026 09:30 · SIRET 12345678900012 · Source landing/),
    ).toBeInTheDocument();
  });

  it('lot H2 : affiche le canal d’arrivée du prospect', async () => {
    listEmployerLeads.mockResolvedValue([lead({ source: 'linkedin/social/2027q1-employeur-lyon' })]);
    renderPage();
    expect(await screen.findByText(/Source linkedin\/social\/2027q1-employeur-lyon/)).toBeInTheDocument();
  });

  it('change le statut d’un prospect', async () => {
    updateEmployerLeadStatus.mockResolvedValue(lead({ status: 'contacted' }));
    renderPage();
    await userEvent.click(await screen.findByRole('combobox', { name: 'Statut de Acme Lyon' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Contacté' }));

    expect(updateEmployerLeadStatus).toHaveBeenCalledWith('l1', 'contacted');
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Statut de Acme Lyon' })).toHaveTextContent('Contacté'),
    );
  });

  it('filtre par statut et exporte le même filtre', async () => {
    listEmployerLeads.mockResolvedValueOnce([lead()]).mockResolvedValueOnce([]);
    renderPage();
    await screen.findByText('Acme Lyon');

    await userEvent.click(screen.getByRole('combobox', { name: 'Filtrer par statut' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Qualifié' }));
    await waitFor(() => expect(listEmployerLeads).toHaveBeenLastCalledWith('qualified'));
    expect(await screen.findByText('Aucun prospect avec ce statut.')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /Exporter en CSV/ }));
    await waitFor(() => expect(saveBlob).toHaveBeenCalled());
    expect(exportEmployerLeadsCsv).toHaveBeenCalledWith('qualified');
  });

  it('dit quand la liste ne se charge pas', async () => {
    listEmployerLeads.mockRejectedValue(new ApiError(503, 'Service indisponible'));
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('Service indisponible');
  });

  it('renvoie un non-admin à l’accueil', async () => {
    authState.role = 'owner';
    renderPage();
    expect(await screen.findByText('Accueil')).toBeInTheDocument();
    expect(listEmployerLeads).not.toHaveBeenCalled();
  });
});
