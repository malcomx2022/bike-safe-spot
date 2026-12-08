import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import Profile from './Profile';

const authState = {
  user: { id: 'u1', email: 'c@example.com', role: 'cyclist', email_verified: true, mfa_enabled: false },
  profile: { id: 'u1', email: 'c@example.com', full_name: 'Jean Test', phone: '' },
  userRole: 'cyclist',
  loading: false,
  signOut: vi.fn(),
  updateSession: vi.fn(),
};

const mfaEnable = vi.fn();
const getNotificationPrefs = vi.fn();
const updateMyProfile = vi.fn();

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => authState }));
vi.mock('@/hooks/usePushNotifications', () => ({
  usePushNotifications: () => ({ status: 'unsupported', busy: false, enable: vi.fn(), disable: vi.fn() }),
}));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    tokenStore: { set: vi.fn(), access: null },
    api: {
      getNotificationPrefs: (...a: unknown[]) => getNotificationPrefs(...a),
      listMyInvitations: async () => ({ email_verified: true, invitations: [] }),
      updateNotificationPrefs: vi.fn(),
      getProfile: async () => authState.profile,
      updateMyProfile: (...a: unknown[]) => updateMyProfile(...a),
      mfaSetup: async () => ({ secret: 'SECRET123', otpauth_url: 'otpauth://totp/test' }),
      mfaEnable: (...args: unknown[]) => mfaEnable(...args),
      mfaDisable: vi.fn(),
      exportMyData: vi.fn(),
      deleteMyAccount: vi.fn(),
      resendVerification: vi.fn(),
    },
  };
});
vi.mock('qrcode', () => ({ default: { toDataURL: async () => 'data:image/png;base64,AAA' } }));

const renderProfile = () =>
  render(
    <MemoryRouter>
      <Profile />
    </MemoryRouter>,
  );

const PREFS = { reservation_reminder: true, new_reservation: true, payment_receipt: true };

describe('Profile', () => {
  beforeEach(() => {
    getNotificationPrefs.mockReset().mockResolvedValue(PREFS);
  });

  it('signale l’échec du chargement des préférences et permet de réessayer', async () => {
    getNotificationPrefs.mockRejectedValueOnce(new Error('réseau'));
    const user = userEvent.setup();
    renderProfile();
    expect(await screen.findByText('Impossible de charger vos préférences.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByText('Reçu de paiement')).toBeInTheDocument();
  });

  it('shows the role in French rather than the API value', async () => {
    renderProfile();
    expect(await screen.findByText('Cycliste')).toBeInTheDocument();
    expect(screen.queryByText('cyclist')).not.toBeInTheDocument();
  });

  it('hides the owner-only notification preference from a cyclist', async () => {
    renderProfile();
    expect(await screen.findByText('Reçu de paiement')).toBeInTheDocument();
    expect(screen.getByText('Rappel de réservation')).toBeInTheDocument();
    // Cette notification n'est envoyée qu'au propriétaire de la conciergerie.
    expect(screen.queryByText('Nouvelle réservation')).not.toBeInTheDocument();
  });

  it('displays the 2FA recovery codes after activation instead of hiding them', async () => {
    mfaEnable.mockResolvedValue({ recovery_codes: ['AAAA-1111', 'BBBB-2222'] });
    const user = userEvent.setup();
    renderProfile();

    await user.click(await screen.findByRole('button', { name: 'Activer la 2FA' }));
    await user.type(await screen.findByPlaceholderText('Code à 6 chiffres'), '123456');
    // Sans le mot de passe du compte, l'activation n'est pas proposée.
    expect(screen.getByRole('button', { name: 'Activer' })).toBeDisabled();
    await user.type(screen.getByLabelText('Votre mot de passe'), 'Pass1234');
    await user.click(screen.getByRole('button', { name: 'Activer' }));
    expect(mfaEnable).toHaveBeenCalledWith('123456', 'Pass1234');

    // Les codes ne sont renvoyés qu'une fois par l'API : ils doivent être visibles.
    expect(await screen.findByText('AAAA-1111')).toBeInTheDocument();
    expect(screen.getByText('BBBB-2222')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Télécharger' })).toBeInTheDocument();

    // On ne bascule sur « 2FA activée » qu'après confirmation explicite.
    await user.click(screen.getByRole('button', { name: "J'ai noté mes codes" }));
    expect(await screen.findByText('Activée')).toBeInTheDocument();
    expect(screen.queryByText('AAAA-1111')).not.toBeInTheDocument();
    // Lot U : la session sait que la 2FA est active (une page rouverte ne repropose pas « Activer »).
    expect(authState.updateSession).toHaveBeenCalledWith({ user: { mfa_enabled: true } });
  });

  it('lot U : le nom enregistré remplace celui de la session', async () => {
    const saved = { ...authState.profile, full_name: 'Jeanne Neuve' };
    updateMyProfile.mockResolvedValueOnce(saved);
    const user = userEvent.setup();
    renderProfile();
    const name = await screen.findByLabelText('Nom complet');
    await user.clear(name);
    await user.type(name, 'Jeanne Neuve');
    await user.click(screen.getByRole('button', { name: /Enregistrer/ }));
    expect(updateMyProfile).toHaveBeenCalledWith({ full_name: 'Jeanne Neuve', phone: '' });
    expect(authState.updateSession).toHaveBeenCalledWith({ profile: saved });
  });

  it('lot S : la 2FA attend une adresse email vérifiée', async () => {
    authState.user = { ...authState.user, email_verified: false };
    try {
      renderProfile();
      expect(await screen.findByText(/Confirmez d’abord votre adresse email/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Activer la 2FA' })).toBeDisabled();
    } finally {
      authState.user = { ...authState.user, email_verified: true };
    }
  });

  it('labels every field of the information card', async () => {
    renderProfile();
    expect(await screen.findByLabelText('Email')).toBeInTheDocument();
    expect(screen.getByLabelText('Nom complet')).toBeInTheDocument();
    expect(screen.getByLabelText('Téléphone')).toBeInTheDocument();
  });
});
