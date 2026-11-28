import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import OwnerConciergeForm from './OwnerConciergeForm';

const createConcierge = vi.fn();
const getConcierge = vi.fn();
const getConfig = vi.fn();

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'o1', email: 'owner@example.com', role: 'owner' },
    userRole: 'owner',
    loading: false,
    signOut: vi.fn(),
  }),
}));
vi.mock('@/hooks/useGeocode', () => ({
  geocodingEnabled: () => false,
  useGeocode: () => [],
}));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    assetUrl: (p: string) => p,
    api: {
      createConcierge: (...a: unknown[]) => createConcierge(...a),
      getConcierge: (...a: unknown[]) => getConcierge(...a),
      getConfig: () => getConfig(),
      updateConcierge: vi.fn(),
      uploadImages: vi.fn(),
    },
  };
});

const renderForm = () =>
  render(
    <MemoryRouter>
      <OwnerConciergeForm />
    </MemoryRouter>,
  );

/** Remplit les champs obligatoires hors coordonnées. */
async function fillBasics(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/Nom de la conciergerie/), 'Conciergerie Test');
  await user.type(screen.getByLabelText(/Adresse/), '12 rue des Lilas');
  await user.type(screen.getByLabelText(/^Ville/), 'Lyon');
  await user.type(screen.getByLabelText(/Code postal/), '69001');
}

describe('OwnerConciergeForm', () => {
  // Les compteurs d'appels, pas les implémentations : les tests posent la leur.
  beforeEach(() => {
    createConcierge.mockClear();
    // Par défaut, réglages indisponibles : le formulaire garde ses valeurs locales.
    getConfig.mockReset().mockRejectedValue(new Error('offline'));
  });

  it('propose les tarifs plateforme à la création', async () => {
    getConfig.mockResolvedValue({
      passes_enabled: true,
      hourly_enabled: true,
      suggested_monthly_rate: 24.9,
      suggested_daily_rate: 6,
    });
    renderForm();

    await vi.waitFor(() => expect(screen.getByLabelText(/Tarif mensuel/)).toHaveValue(24.9));
    expect(screen.getByLabelText(/Tarif journalier/)).toHaveValue(6);
  });

  it('no longer defaults every new concierge to the middle of Paris', async () => {
    const user = userEvent.setup();
    renderForm();

    expect(screen.getByLabelText(/Latitude/)).toHaveValue(null);
    expect(screen.getByLabelText(/Longitude/)).toHaveValue(null);

    await fillBasics(user);
    await user.click(screen.getByRole('button', { name: /Créer la conciergerie/ }));

    // Sans position, la fiche serait introuvable sur la carte : on refuse.
    expect(await screen.findByText(/Localisez votre adresse/)).toBeInTheDocument();
    expect(createConcierge).not.toHaveBeenCalled();
  });

  it('sends the coordinates the owner actually entered', async () => {
    createConcierge.mockResolvedValue({ id: 'cs1' });
    const user = userEvent.setup();
    renderForm();

    await fillBasics(user);
    await user.type(screen.getByLabelText(/Latitude/), '45.764');
    await user.type(screen.getByLabelText(/Longitude/), '4.8357');
    await user.click(screen.getByRole('button', { name: /Créer la conciergerie/ }));

    await vi.waitFor(() => expect(createConcierge).toHaveBeenCalled());
    expect(createConcierge.mock.calls[0][0]).toMatchObject({ latitude: 45.764, longitude: 4.8357 });
  });

  it('refuses a daily rate cheaper than the hourly one', async () => {
    const user = userEvent.setup();
    renderForm();

    await fillBasics(user);
    await user.type(screen.getByLabelText(/Latitude/), '45.764');
    await user.type(screen.getByLabelText(/Longitude/), '4.8357');
    const hourly = screen.getByLabelText(/Tarif horaire/);
    await user.clear(hourly);
    await user.type(hourly, '10');
    const daily = screen.getByLabelText(/Tarif journalier/);
    await user.clear(daily);
    await user.type(daily, '5');
    await user.click(screen.getByRole('button', { name: /Créer la conciergerie/ }));

    // 23 h coûteraient 230 €, et 24 h seulement 5 €.
    expect(await screen.findByText(/au moins égal au tarif horaire/)).toBeInTheDocument();
    expect(createConcierge).not.toHaveBeenCalled();
  });

  it('surfaces the validation errors that had no place to be displayed', async () => {
    const user = userEvent.setup();
    renderForm();

    await fillBasics(user);
    await user.type(screen.getByLabelText(/Latitude/), '45.764');
    await user.type(screen.getByLabelText(/Longitude/), '4.8357');
    const weekly = screen.getByLabelText(/Tarif hebdomadaire/);
    await user.clear(weekly);
    await user.type(weekly, '5000');
    await user.click(screen.getByRole('button', { name: /Créer la conciergerie/ }));

    // Auparavant : erreur posée dans l'état, jamais rendue, bouton en apparence inerte.
    expect(await screen.findByText(/Tarif hebdomadaire maximum/)).toBeInTheDocument();
    expect(createConcierge).not.toHaveBeenCalled();
  });

  it('warns before discarding an edited form', async () => {
    const user = userEvent.setup();
    renderForm();

    await user.type(screen.getByLabelText(/Nom de la conciergerie/), 'Brouillon');
    await user.click(screen.getByRole('button', { name: /Annuler/ }));

    expect(await screen.findByText('Quitter sans enregistrer ?')).toBeInTheDocument();
  });
});
