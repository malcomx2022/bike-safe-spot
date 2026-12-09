import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import OwnerConciergeForm from './OwnerConciergeForm';
import { ApiError } from '@/lib/api';

const createConcierge = vi.fn();
const getConcierge = vi.fn();
const getConfig = vi.fn();
const updateConcierge = vi.fn();
const toast = vi.fn();

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'o1', email: 'owner@example.com', role: 'owner' },
    userRole: 'owner',
    loading: false,
    signOut: vi.fn(),
  }),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));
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
      updateConcierge: (...a: unknown[]) => updateConcierge(...a),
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

const existing = {
  id: 'c1', name: 'Abri des Halles', address: '4 rue des Halles', city: 'Lyon', postal_code: '69001',
  description: '', capacity: 6, hourly_rate: 2, daily_rate: 15, weekly_rate: null, monthly_rate: 25,
  cancellation_cutoff_hours: 24, cancellation_fee_rate: 0, latitude: 45.76, longitude: 4.83,
  amenities: [], images: [], approval_status: 'approved',
};

const renderEdit = () =>
  render(
    <MemoryRouter initialEntries={['/owner/concierge/c1/edit']}>
      <Routes>
        <Route path="/owner/concierge/:id/edit" element={<OwnerConciergeForm />} />
        <Route path="/owner/concierges" element={<p>Mes conciergeries</p>} />
      </Routes>
    </MemoryRouter>,
  );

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

  it('lot AF (F7) — un équipement choisi est annoncé (aria-pressed)', async () => {
    const user = userEvent.setup();
    renderForm();
    const button = await screen.findByRole('button', { name: 'Surveillance 24/7' });
    expect(button).toHaveAttribute('aria-pressed', 'false');
    await user.click(button);
    expect(button).toHaveAttribute('aria-pressed', 'true');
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

  it('warns that editing an online listing sends it back to review, and says so once saved', async () => {
    getConcierge.mockResolvedValue(existing);
    updateConcierge.mockResolvedValue({ ...existing, approval_status: 'pending' });
    toast.mockClear();
    const user = userEvent.setup();
    renderEdit();

    expect(await screen.findByRole('note')).toHaveTextContent(/la renverra en validation/);
    const address = screen.getByLabelText(/Adresse/);
    await user.clear(address);
    await user.type(address, '99 rue Ailleurs');
    await user.click(screen.getByRole('button', { name: 'Mettre à jour' }));

    expect(await screen.findByText('Mes conciergeries')).toBeInTheDocument();
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ description: expect.stringMatching(/repasse en validation/) }),
    );
  });

  it('shows no such warning on a listing that is not online yet', async () => {
    getConcierge.mockResolvedValue({ ...existing, approval_status: 'pending' });
    renderEdit();
    expect(await screen.findByDisplayValue('Abri des Halles')).toBeInTheDocument();
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('ne présente pas un formulaire vide quand la fiche ne se charge pas (Lot H)', async () => {
    // Enregistrer ce formulaire vide aurait effacé photos, description, équipements et tarifs.
    getConcierge.mockReset().mockRejectedValueOnce(new ApiError(503, 'Service indisponible'));
    updateConcierge.mockClear();
    renderEdit();
    expect(await screen.findByText('Service indisponible')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Nom de la conciergerie/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Mettre à jour/ })).not.toBeInTheDocument();

    getConcierge.mockResolvedValue(existing);
    await userEvent.setup().click(screen.getByRole('button', { name: /Réessayer/ }));
    expect(await screen.findByDisplayValue('Abri des Halles')).toBeInTheDocument();
    expect(updateConcierge).not.toHaveBeenCalled();
  });
});
