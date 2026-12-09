import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ApiError } from '@/lib/api';
import Auth from './Auth';

const signIn = vi.fn();
const signUp = vi.fn();
const navigate = vi.fn();

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: null, signIn, signUp, userRole: null, loading: false }),
}));
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return { ...actual, useNavigate: () => navigate };
});

const renderAt = (path = '/auth', state?: unknown) =>
  render(
    <MemoryRouter initialEntries={[{ pathname: path.split('?')[0], search: path.includes('?') ? `?${path.split('?')[1]}` : '', state }]}>
      <Auth />
    </MemoryRouter>,
  );

const fillLogin = async (user: ReturnType<typeof userEvent.setup>, password = 'Pass1234') => {
  await user.type(screen.getByLabelText('Email'), 'jean@example.com');
  await user.type(screen.getByLabelText('Mot de passe'), password);
  await user.click(screen.getByRole('button', { name: 'Se connecter' }));
};

describe('Auth', () => {
  beforeEach(() => {
    signIn.mockReset();
    signUp.mockReset();
    navigate.mockReset();
    signIn.mockResolvedValue({ error: null, mfaRequired: false });
    signUp.mockResolvedValue({ error: null });
  });

  it('garde l’échec de connexion à l’écran', async () => {
    // Les erreurs ne passaient que par un toast : quelques secondes plus tard,
    // le formulaire ne portait plus aucune trace du refus.
    signIn.mockResolvedValue({
      error: new ApiError(401, 'Email ou mot de passe incorrect'),
      mfaRequired: false,
    });
    const user = userEvent.setup();
    renderAt();
    await fillLogin(user);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Email ou mot de passe incorrect');
  });

  it('reprend le message exact du serveur pour un compte verrouillé', async () => {
    // Le serveur distingue verrouillage, suspension et identifiants faux ; la
    // page doit rendre son message, pas un texte générique.
    signIn.mockResolvedValue({
      error: new ApiError(423, 'Compte temporairement verrouillé suite à trop de tentatives.'),
      mfaRequired: false,
    });
    const user = userEvent.setup();
    renderAt();
    await fillLogin(user);

    expect(await screen.findByRole('alert')).toHaveTextContent(/verrouillé/);
  });

  it('vide le mot de passe après un refus', async () => {
    signIn.mockResolvedValue({ error: new ApiError(401, 'Email ou mot de passe incorrect'), mfaRequired: false });
    const user = userEvent.setup();
    renderAt();
    await fillLogin(user, 'MauvaisMotDePasse1');

    await screen.findByRole('alert');
    expect(screen.getByLabelText('Mot de passe')).toHaveValue('');
  });

  it('ouvre l’onglet inscription quand l’URL le demande', async () => {
    // Le bouton « Inscription » de la barre de navigation menait à /auth, qui
    // s'ouvrait sur l'onglet Connexion.
    renderAt('/auth?tab=signup');
    expect(await screen.findByRole('button', { name: "S'inscrire" })).toBeInTheDocument();
  });

  it('garde l’échec d’inscription à l’écran', async () => {
    signUp.mockResolvedValue({ error: new ApiError(409, 'Un compte existe déjà avec cet email') });
    const user = userEvent.setup();
    renderAt('/auth?tab=signup');

    await user.type(screen.getByLabelText('Nom complet'), 'Jean Dupont');
    await user.type(screen.getByLabelText('Email'), 'jean@example.com');
    await user.type(screen.getByLabelText('Mot de passe'), 'Pass1234');
    await user.type(screen.getByLabelText('Confirmer le mot de passe'), 'Pass1234');
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: "S'inscrire" }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Un compte existe déjà avec cet email');
  });

  it('annonce aux gestionnaires de mots de passe quoi remplir', async () => {
    // Aucun `autocomplete` n'était renseigné, alors que /reset-password le fait.
    renderAt();
    expect(screen.getByLabelText('Email')).toHaveAttribute('autocomplete', 'username');
    expect(screen.getByLabelText('Mot de passe')).toHaveAttribute('autocomplete', 'current-password');
  });

  it('permet de relire le mot de passe saisi', async () => {
    const user = userEvent.setup();
    renderAt();
    const field = screen.getByLabelText('Mot de passe');
    expect(field).toHaveAttribute('type', 'password');

    await user.click(screen.getByRole('button', { name: 'Afficher le mot de passe' }));
    expect(field).toHaveAttribute('type', 'text');
  });

  it('demande le code 2FA sans crier à l’erreur', async () => {
    signIn.mockResolvedValue({ error: new ApiError(401, 'Code requis'), mfaRequired: true });
    const user = userEvent.setup();
    renderAt();
    await fillLogin(user);

    expect(await screen.findByLabelText(/Code de vérification/)).toBeInTheDocument();
    // Un premier passage sans code est une étape du parcours, pas un échec.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('refuse une inscription sans consentement RGPD', async () => {
    const user = userEvent.setup();
    renderAt('/auth?tab=signup');

    await user.type(screen.getByLabelText('Nom complet'), 'Jean Dupont');
    await user.type(screen.getByLabelText('Email'), 'jean@example.com');
    await user.type(screen.getByLabelText('Mot de passe'), 'Pass1234');
    await user.type(screen.getByLabelText('Confirmer le mot de passe'), 'Pass1234');
    await user.click(screen.getByRole('button', { name: "S'inscrire" }));

    expect(
      await screen.findByText(/Vous devez certifier avoir 18 ans ou plus/),
    ).toBeInTheDocument();
    expect(signUp).not.toHaveBeenCalled();
  });

  it('ramène après connexion à la page d’origine, lien de contrôle scanné compris', async () => {
    const from = '/controle#qr=BC1.a.b.123456';
    const user = userEvent.setup();
    renderAt('/auth', { from });
    // Changer d'onglet ne fait pas perdre la page de retour.
    await user.click(screen.getByRole('tab', { name: 'Inscription' }));
    await user.click(screen.getByRole('tab', { name: 'Connexion' }));
    await fillLogin(user);
    expect(navigate).toHaveBeenCalledWith(from, { replace: true });
  });

  it('ne renvoie jamais hors de l’application après connexion', async () => {
    for (const from of ['https://evil.example/', '//evil.example/x', '/\\evil.example', 'controle', 42]) {
      navigate.mockReset();
      const user = userEvent.setup();
      const { unmount } = renderAt('/auth', { from });
      await fillLogin(user);
      expect(navigate).toHaveBeenCalledWith('/', { replace: true });
      unmount();
    }
  });
});
