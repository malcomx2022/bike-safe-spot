import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ApiError } from '@/lib/api';
import { captureAttribution } from '@/lib/attribution';
import Employers from './Employers';

const createEmployerLead = vi.fn();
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
  return { ...actual, api: { createEmployerLead: (...a: unknown[]) => createEmployerLead(...a) } };
});

const settings = {
  passes_enabled: true,
  hourly_enabled: true,
  suggested_monthly_rate: 24.9,
  suggested_daily_rate: 6,
  employer_per_employee_price: 3,
  employer_min_employees: 50,
};

const renderPage = () =>
  render(
    <MemoryRouter>
      <Employers />
    </MemoryRouter>,
  );

async function fillForm(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/Entreprise/), 'Acme Lyon');
  await user.type(screen.getByLabelText(/Votre nom/), 'Camille Martin');
  await user.type(screen.getByLabelText(/Email professionnel/), 'camille@acme.fr');
}

describe('Employers', () => {
  beforeEach(() => {
    config.current = settings;
    createEmployerLead.mockReset().mockResolvedValue({ ok: true });
    sessionStorage.clear();
  });

  it('estime le budget avec les tarifs des réglages, minimum facturé compris', async () => {
    const user = userEvent.setup();
    renderPage();

    // 100 × 3 € + 10 pass × 24,90 € × 50 %
    expect(screen.getByText(/300,00\s€ \/ mois/)).toBeInTheDocument();
    expect(screen.getByText(/124,50\s€ \/ mois/)).toBeInTheDocument();
    expect(screen.getByText(/424,50\s€ \/ mois/)).toBeInTheDocument();

    const employees = screen.getByLabelText('Salariés');
    await user.clear(employees);
    await user.type(employees, '20');
    // Sous le minimum de 50 salariés, c'est le minimum qui est facturé.
    expect(screen.getByText(/150,00\s€ \/ mois/)).toBeInTheDocument();
  });

  it('dit quand l’estimation n’est pas encore disponible', () => {
    config.current = undefined;
    renderPage();
    expect(screen.getByText(/L'estimation s'affiche dès que les tarifs sont chargés/)).toBeInTheDocument();
  });

  it('envoie la demande avec l’effectif et confirme l’envoi', async () => {
    const user = userEvent.setup();
    renderPage();
    await fillForm(user);
    await user.click(screen.getByRole('button', { name: 'Être recontacté' }));

    expect(createEmployerLead).toHaveBeenCalledWith(
      expect.objectContaining({
        company: 'Acme Lyon',
        contact_name: 'Camille Martin',
        email: 'camille@acme.fr',
        employees: 100,
        website: '',
        // Sans UTM capturé, rien n'est envoyé : le serveur pose `landing`.
        source: undefined,
      }),
    );
    expect(await screen.findByRole('status')).toHaveTextContent('camille@acme.fr');
  });

  it('lot H2 : envoie le canal d’arrivée capturé comme source', async () => {
    captureAttribution('?utm_source=linkedin&utm_medium=social&utm_campaign=2027q1-employeur-lyon');
    const user = userEvent.setup();
    renderPage();
    await fillForm(user);
    await user.click(screen.getByRole('button', { name: 'Être recontacté' }));

    expect(createEmployerLead).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'linkedin/social/2027q1-employeur-lyon' }),
    );
  });

  it('affiche le refus du serveur et garde la saisie', async () => {
    createEmployerLead.mockRejectedValue(new ApiError(400, 'Le SIRET compte 14 chiffres'));
    const user = userEvent.setup();
    renderPage();
    await fillForm(user);
    await user.type(screen.getByLabelText(/SIRET/), '123');
    await user.click(screen.getByRole('button', { name: 'Être recontacté' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Le SIRET compte 14 chiffres');
    expect(screen.getByLabelText(/Entreprise/)).toHaveValue('Acme Lyon');
  });

  it('cache le pot de miel aux visiteurs et au clavier', () => {
    renderPage();
    const honeypot = document.getElementById('website')!;
    expect(honeypot).toHaveAttribute('tabindex', '-1');
    expect(honeypot.closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it('lot U : tarifs illisibles, l’estimation le dit et propose de réessayer', async () => {
    config.current = undefined;
    config.isError = true;
    try {
      renderPage();
      expect(screen.getByText('Estimation indisponible')).toBeInTheDocument();
      await userEvent.setup().click(screen.getByRole('button', { name: 'Réessayer' }));
      expect(config.refetch).toHaveBeenCalled();
    } finally {
      config.isError = false;
    }
  });
});
