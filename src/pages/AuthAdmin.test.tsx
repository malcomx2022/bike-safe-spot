import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ApiError } from '@/lib/api';
import AuthAdmin from './AuthAdmin';

const signUp = vi.fn();
const authConfig = vi.fn();
const navigate = vi.fn();

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: null, signUp, userRole: null, loading: false }),
}));
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return { ...actual, useNavigate: () => navigate };
});
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, api: { authConfig: (...a: unknown[]) => authConfig(...a) } };
});

const renderPage = () =>
  render(
    <MemoryRouter>
      <AuthAdmin />
    </MemoryRouter>,
  );

const fillForm = async (
  user: ReturnType<typeof userEvent.setup>,
  { password = 'Pass1234', terms = true } = {},
) => {
  await user.type(screen.getByLabelText(/Code administrateur/), 'code-admin-secret');
  await user.type(screen.getByLabelText('Nom complet'), 'Admin Dupont');
  await user.type(screen.getByLabelText('Email'), 'admin@example.com');
  await user.type(screen.getByLabelText('Mot de passe'), password);
  await user.type(screen.getByLabelText('Confirmer le mot de passe'), password);
  if (terms) await user.click(screen.getByRole('checkbox'));
  await user.click(screen.getByRole('button', { name: /Créer le compte administrateur/ }));
};

describe('AuthAdmin', () => {
  beforeEach(() => {
    signUp.mockReset();
    authConfig.mockReset();
    navigate.mockReset();
    signUp.mockResolvedValue({ error: null });
    authConfig.mockResolvedValue({ admin_signup_enabled: true });
  });

  it('peut être soumise', async () => {
    // Le schéma exigeait `acceptTerms: true` sans que la case existe dans le
    // formulaire : la validation échouait toujours, son message n'était rendu
    // nulle part, et le clic n'envoyait aucune requête.
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('checkbox');
    await fillForm(user);

    await waitFor(() => expect(signUp).toHaveBeenCalled());
    const [email, , fullName, role, acceptTerms, adminCode] = signUp.mock.calls.at(-1)!;
    expect({ email, fullName, role, acceptTerms, adminCode }).toEqual({
      email: 'admin@example.com',
      fullName: 'Admin Dupont',
      role: 'admin',
      acceptTerms: true,
      adminCode: 'code-admin-secret',
    });
  });

  it('recueille le consentement RGPD avant d’inscrire', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('checkbox');
    await fillForm(user, { terms: false });

    expect(await screen.findByText(/Vous devez certifier avoir 18 ans ou plus/)).toBeInTheDocument();
    expect(signUp).not.toHaveBeenCalled();
  });

  it('applique la même politique de mot de passe que le serveur', async () => {
    // `z.string().min(8)` laissait passer « motdepasse », que le serveur refuse
    // en 400 pour absence de majuscule et de chiffre.
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('checkbox');
    await fillForm(user, { password: 'motdepasse' });

    // zod remonte les deux manquements (majuscule, chiffre) ; le formulaire
    // n'affiche que le dernier.
    expect(await screen.findByText(/au moins (une majuscule|un chiffre)/)).toBeInTheDocument();
    expect(signUp).not.toHaveBeenCalled();
  });

  it('annonce l’indisponibilité au lieu de faire remplir un formulaire condamné', async () => {
    // Le serveur désactive l'inscription administrateur en production par
    // défaut : le formulaire ne menait qu'à un 403 en toast fugace.
    authConfig.mockResolvedValue({ admin_signup_enabled: false });
    renderPage();

    expect(await screen.findByText(/inscription administrateur est désactivée/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Créer le compte administrateur/ })).not.toBeInTheDocument();
  });

  it('garde le refus du serveur à l’écran', async () => {
    signUp.mockResolvedValue({ error: new ApiError(403, 'Code administrateur invalide') });
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('checkbox');
    await fillForm(user);

    // `findByRole('alert')` ne discrimine pas ici : l'encart d'information de
    // la page est un `Alert` shadcn, qui porte déjà ce rôle.
    expect(await screen.findByText('Code administrateur invalide')).toBeInTheDocument();
  });

  it('laisse le formulaire si la sonde de configuration échoue', async () => {
    // Le serveur reste seul juge à la soumission : une sonde en échec ne doit
    // pas condamner la page.
    authConfig.mockRejectedValue(new ApiError(503, 'Service indisponible'));
    renderPage();

    expect(
      await screen.findByRole('button', { name: /Créer le compte administrateur/ }),
    ).toBeInTheDocument();
  });
});
