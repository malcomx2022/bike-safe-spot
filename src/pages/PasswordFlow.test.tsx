import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { ApiError } from '@/lib/api';
import ForgotPassword from './ForgotPassword';
import ResetPassword from './ResetPassword';
import VerifyEmail from './VerifyEmail';

const forgotPassword = vi.fn();
const resetPassword = vi.fn();
const verifyEmail = vi.fn();
const navigate = vi.fn();
let authState: { user: { id: string; email: string; role: string } | null; loading: boolean };

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return { ...actual, useNavigate: () => navigate };
});
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => authState }));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    api: {
      forgotPassword: (...a: unknown[]) => forgotPassword(...a),
      resetPassword: (...a: unknown[]) => resetPassword(...a),
      verifyEmail: (...a: unknown[]) => verifyEmail(...a),
    },
  };
});

function AuthProbe() {
  const location = useLocation();
  return <p data-testid="from">{(location.state as { from?: string } | null)?.from}</p>;
}

const renderAt = (node: React.ReactNode, path: string) =>
  render(<MemoryRouter initialEntries={[path]}>{node}</MemoryRouter>);

beforeEach(() => {
  for (const fn of [forgotPassword, resetPassword, verifyEmail, navigate]) fn.mockReset();
  forgotPassword.mockResolvedValue(undefined);
  resetPassword.mockResolvedValue(undefined);
  verifyEmail.mockResolvedValue(undefined);
  authState = { user: { id: 'u1', email: 'moi@example.com', role: 'cyclist' }, loading: false };
});

describe('ForgotPassword', () => {
  it('ne révèle pas si l’adresse est enregistrée', async () => {
    // Réponse anti-énumération : la même confirmation dans les deux cas, comme
    // le 200 systématique de /auth/forgot-password.
    const user = userEvent.setup();
    renderAt(<ForgotPassword />, '/forgot-password');

    await user.type(screen.getByLabelText('Email'), 'inconnu@example.com');
    await user.click(screen.getByRole('button', { name: /Envoyer le lien/ }));

    expect(await screen.findByText(/Si un compte existe pour/)).toBeInTheDocument();
    expect(forgotPassword).toHaveBeenCalledWith('inconnu@example.com');
  });

  it('affiche un échec d’envoi au lieu d’une fausse confirmation', async () => {
    // Une panne d'envoi ne doit pas se déguiser en « email parti » : la
    // confirmation anti-énumération ne vaut que si l'appel a abouti.
    forgotPassword.mockRejectedValue(new ApiError(503, 'Service indisponible'));
    const user = userEvent.setup();
    renderAt(<ForgotPassword />, '/forgot-password');

    await user.type(screen.getByLabelText('Email'), 'jean@example.com');
    await user.click(screen.getByRole('button', { name: /Envoyer le lien/ }));

    expect(await screen.findByText('Service indisponible')).toBeInTheDocument();
    expect(screen.queryByText(/Si un compte existe pour/)).not.toBeInTheDocument();
  });
});

describe('ResetPassword', () => {
  it('oriente vers une nouvelle demande quand le lien est incomplet', async () => {
    renderAt(<ResetPassword />, '/reset-password');
    expect(await screen.findByText(/Lien de réinitialisation invalide/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Demander un nouveau lien/ })).toBeInTheDocument();
  });

  it('applique la politique de mot de passe avant d’appeler le serveur', async () => {
    const user = userEvent.setup();
    renderAt(<ResetPassword />, '/reset-password?token=abc');

    await user.type(screen.getByLabelText('Nouveau mot de passe'), 'court');
    await user.type(screen.getByLabelText('Confirmer le mot de passe'), 'court');
    await user.click(screen.getByRole('button', { name: /Réinitialiser/ }));

    expect(await screen.findByText(/au moins 8 caractères/)).toBeInTheDocument();
    expect(resetPassword).not.toHaveBeenCalled();
  });

  it('signale un jeton expiré sans faire disparaître le message', async () => {
    resetPassword.mockRejectedValue(new ApiError(400, 'Lien expiré ou déjà utilisé'));
    const user = userEvent.setup();
    renderAt(<ResetPassword />, '/reset-password?token=abc');

    await user.type(screen.getByLabelText('Nouveau mot de passe'), 'Pass1234');
    await user.type(screen.getByLabelText('Confirmer le mot de passe'), 'Pass1234');
    await user.click(screen.getByRole('button', { name: /Réinitialiser/ }));

    expect(await screen.findByText('Lien expiré ou déjà utilisé')).toBeInTheDocument();
  });

  it('permet de relire les deux saisies', async () => {
    const user = userEvent.setup();
    renderAt(<ResetPassword />, '/reset-password?token=abc');
    const field = screen.getByLabelText('Nouveau mot de passe');
    expect(field).toHaveAttribute('type', 'password');

    await user.click(screen.getAllByRole('button', { name: 'Afficher le mot de passe' })[0]);
    expect(field).toHaveAttribute('type', 'text');
  });
});

describe('VerifyEmail', () => {
  it('ne consomme le jeton qu’une fois', async () => {
    // Le jeton est à usage unique : la double invocation des effets en mode
    // strict le brûlerait avant que l'utilisateur ne voie le résultat.
    renderAt(<VerifyEmail />, '/verify-email?token=abc');
    await screen.findByText(/est confirmée/);
    expect(verifyEmail).toHaveBeenCalledTimes(1);
  });

  it('affiche le motif du refus', async () => {
    verifyEmail.mockRejectedValue(new ApiError(400, 'Lien de vérification expiré'));
    renderAt(<VerifyEmail />, '/verify-email?token=abc');
    expect(await screen.findByText('Lien de vérification expiré')).toBeInTheDocument();
  });

  it('passe par la connexion sans session, puis revient sur le lien (Lot X)', async () => {
    // Le lien ne confirme l'adresse que pour la personne connectée au compte visé : sinon,
    // qui s'inscrit avec l'adresse d'un autre la faisait vérifier par la vraie titulaire.
    authState = { user: null, loading: false };
    render(
      <MemoryRouter initialEntries={['/verify-email?token=abc']}>
        <Routes>
          <Route path="/verify-email" element={<VerifyEmail />} />
          <Route path="/auth" element={<AuthProbe />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('from')).toHaveTextContent('/verify-email?token=abc');
    expect(verifyEmail).not.toHaveBeenCalled();
  });

  it('attend la session avant d’appeler le serveur', async () => {
    authState = { user: null, loading: true };
    renderAt(<VerifyEmail />, '/verify-email?token=abc');
    expect(screen.getByText(/Vérification en cours/)).toBeInTheDocument();
    expect(verifyEmail).not.toHaveBeenCalled();
  });

  it('dit pour quel compte le lien a échoué', async () => {
    verifyEmail.mockRejectedValue(new ApiError(400, 'Lien de vérification invalide ou expiré'));
    renderAt(<VerifyEmail />, '/verify-email?token=abc');
    expect(await screen.findByText(/connecté·e en tant que\s+moi@example.com/)).toBeInTheDocument();
  });

  it('n’appelle pas le serveur sans jeton', async () => {
    renderAt(<VerifyEmail />, '/verify-email');
    await waitFor(() =>
      expect(screen.getByText(/Lien de vérification invalide/)).toBeInTheDocument(),
    );
    expect(verifyEmail).not.toHaveBeenCalled();
  });
});
