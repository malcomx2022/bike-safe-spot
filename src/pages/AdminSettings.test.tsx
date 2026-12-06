import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ApiError } from '@/lib/api';
import { Toaster } from '@/components/ui/toaster';
import AdminSettings from './AdminSettings';

const getConfig = vi.fn();
const updateConfig = vi.fn();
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
      getConfig: () => getConfig(),
      updateConfig: (...a: unknown[]) => updateConfig(...a),
    },
  };
});

const config = {
  passes_enabled: true,
  hourly_enabled: true,
  suggested_monthly_rate: 24.9,
  suggested_daily_rate: 6,
  employer_per_employee_price: 3,
  employer_min_employees: 50,
};

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/admin/settings']}>
      <Routes>
        <Route path="/admin/settings" element={<AdminSettings />} />
        <Route path="/" element={<p>Accueil</p>} />
      </Routes>
      {/* `App.tsx` monte le Toaster : sans lui, les refus du serveur restent invisibles. */}
      <Toaster />
    </MemoryRouter>,
  );

describe('AdminSettings', () => {
  beforeEach(() => {
    authState.role = 'admin';
    getConfig.mockReset().mockResolvedValue(config);
    updateConfig.mockReset();
  });

  it('n’envoie que le réglage modifié', async () => {
    updateConfig.mockResolvedValue({ ...config, hourly_enabled: false });
    const user = userEvent.setup();
    renderPage();

    const save = await screen.findByRole('button', { name: 'Enregistrer' });
    expect(save).toBeDisabled();

    await user.click(screen.getByRole('switch', { name: /Accès à l’heure/ }));
    await user.click(save);

    expect(updateConfig).toHaveBeenCalledWith({ hourly_enabled: false });
    await vi.waitFor(() => expect(save).toBeDisabled());
  });

  it('affiche le refus du serveur sans perdre la saisie', async () => {
    updateConfig.mockRejectedValue(new ApiError(400, 'Valeur hors bornes'));
    const user = userEvent.setup();
    renderPage();

    const rate = await screen.findByLabelText(/Tarif mensuel proposé/);
    await user.clear(rate);
    await user.type(rate, '30');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));

    expect(await screen.findByText('Valeur hors bornes')).toBeInTheDocument();
    expect(rate).toHaveValue(30);
  });

  it('dit quand les réglages ne se chargent pas', async () => {
    getConfig.mockRejectedValue(new ApiError(503, 'Service indisponible'));
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('Service indisponible');
  });

  it('propose de réessayer après un échec de chargement (lot C)', async () => {
    getConfig.mockReset().mockRejectedValueOnce(new ApiError(503, 'Service indisponible')).mockResolvedValueOnce(config);
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByText('Parcours')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('renvoie un non-admin à l’accueil', async () => {
    authState.role = 'owner';
    renderPage();
    expect(await screen.findByText('Accueil')).toBeInTheDocument();
  });
});
