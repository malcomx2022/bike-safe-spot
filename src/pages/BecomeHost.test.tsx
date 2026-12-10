import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '@/lib/api';
import BecomeHost from './BecomeHost';

const createHostLead = vi.fn();
const getCommissionSettings = vi.fn();
const config = vi.hoisted(() => ({
  current: undefined as Record<string, unknown> | undefined,
  isError: false,
  refetch: vi.fn(),
}));

vi.mock('@/hooks/useConfig', () => ({
  useConfig: () => config.current,
  useConfigQuery: () => ({ data: config.current, isError: config.isError, refetch: config.refetch }),
}));
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: null, userRole: null, loading: false, signOut: vi.fn() }),
}));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    api: {
      createHostLead: (...a: unknown[]) => createHostLead(...a),
      getCommissionSettings: () => getCommissionSettings(),
    },
  };
});

const settings = { suggested_monthly_rate: 24.9, suggested_daily_rate: 6 };
const commission = { id: 'c1', commission_rate: 0.18, fixed_fee: 0.5, is_active: true, scheduled: null };

const renderPage = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <BecomeHost />
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe('BecomeHost', () => {
  beforeEach(() => {
    config.current = settings;
    config.isError = false;
    createHostLead.mockReset().mockResolvedValue({ ok: true });
    getCommissionSettings.mockReset().mockResolvedValue(commission);
    sessionStorage.clear();
  });

  it('simule les revenus avec le taux en vigueur et les prix proposés', async () => {
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByText(/18 % \+ 0,50 € par paiement, soit 4,98/)).toBeInTheDocument();
    // 10 places à 50 % : 5 pass à 24,90 € = 124,50 €, net 99,60 €.
    expect(screen.getByText(/124,50/)).toBeInTheDocument();
    expect(screen.getByText(/99,60/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'À la journée' }));
    expect(screen.getByLabelText('Prix de la journée (€)')).toHaveValue(6);
    // 5 places occupées × 30 jours à 6 € = 900 €.
    expect(screen.getByText(/900,00/)).toBeInTheDocument();
  });

  it('propose de réessayer si le taux ne se charge pas, sans inventer de montant', async () => {
    getCommissionSettings.mockRejectedValue(new ApiError(500, 'boom'));
    renderPage();
    expect(await screen.findByText('Simulation indisponible')).toBeInTheDocument();
    expect(screen.queryByText(/Vos revenus estimés/)).not.toBeInTheDocument();
  });

  it('envoie la demande de rappel avec les places du simulateur et la source', async () => {
    const user = userEvent.setup();
    sessionStorage.setItem('bsc_attribution', 'linkedin/social/hotes');
    renderPage();
    const form = screen.getByRole('button', { name: 'Être rappelé' }).closest('form')!;
    await user.type(within(form).getByLabelText(/Établissement/), 'Hôtel des Canuts');
    await user.click(within(form).getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: 'Hôtel' }));
    await user.type(within(form).getByLabelText(/Votre nom/), 'Camille Martin');
    await user.type(within(form).getByLabelText(/Email/), 'camille@canuts.fr');
    await user.click(within(form).getByRole('button', { name: 'Être rappelé' }));

    expect(createHostLead).toHaveBeenCalledWith(
      expect.objectContaining({
        business_name: 'Hôtel des Canuts',
        business_type: 'hotel',
        email: 'camille@canuts.fr',
        spots: 10,
        source: 'linkedin/social/hotes',
      }),
    );
    expect(await screen.findByRole('status')).toHaveTextContent('camille@canuts.fr');
  });

  it('exige le type d’établissement avant l’envoi', async () => {
    const user = userEvent.setup();
    renderPage();
    const form = screen.getByRole('button', { name: 'Être rappelé' }).closest('form')!;
    await user.type(within(form).getByLabelText(/Établissement/), 'Café du Rhône');
    await user.type(within(form).getByLabelText(/Votre nom/), 'Sam');
    await user.type(within(form).getByLabelText(/Email/), 'sam@cafe.fr');
    await user.click(within(form).getByRole('button', { name: 'Être rappelé' }));
    expect(screen.getByRole('alert')).toHaveTextContent("Indiquez le type d'établissement.");
    expect(createHostLead).not.toHaveBeenCalled();
  });

  it('ouvre l’inscription directement sur le compte hôte', () => {
    renderPage();
    expect(screen.getByRole('link', { name: 'Créer mon compte hôte' })).toHaveAttribute('href', '/auth?tab=signup&role=owner');
  });
});
