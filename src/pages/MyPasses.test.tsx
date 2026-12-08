import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { PassDTO } from '@/lib/apiTypes';
import { ApiError } from '@/lib/api';
import MyPasses from './MyPasses';

const listMyPasses = vi.fn();
const cancelPass = vi.fn();
const resumePassPayment = vi.fn();
const toast = vi.fn();
const authState = vi.hoisted(() => ({ loggedIn: true }));

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: authState.loggedIn ? { id: 'u1', email: 'c@example.com', role: 'cyclist' } : null,
    userRole: 'cyclist',
    loading: false,
    signOut: vi.fn(),
  }),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));
// Le formulaire de carte Stripe est remplacé par un bouton qui « paie ».
vi.mock('@/components/StripePaymentDialog', () => ({
  StripePaymentDialog: (p: { amountLabel: string; onPaid: () => void }) => (
    <div role="dialog" aria-label="Paiement">
      <button onClick={() => p.onPaid()}>Payer {p.amountLabel}</button>
    </div>
  ),
}));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    api: {
      listMyPasses: (...a: unknown[]) => listMyPasses(...a),
      cancelPass: (...a: unknown[]) => cancelPass(...a),
      resumePassPayment: (...a: unknown[]) => resumePassPayment(...a),
    },
  };
});

const pass = (over: Partial<PassDTO> = {}): PassDTO => ({
  id: 'p1',
  status: 'active',
  auto_renew: true,
  starts_at: '2026-11-01T09:00:00.000Z',
  ends_at: '2026-12-01T09:00:00.000Z',
  created_at: '2026-11-01T09:00:00.000Z',
  plan: { code: 'monthly', name: 'Pass mensuel', duration_days: 30 },
  concierge_services: { id: 'c1', name: 'Abri Part-Dieu', address: '1 rue Test', city: 'Lyon' },
  ...over,
});

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/passes']}>
      <Routes>
        <Route path="/passes" element={<MyPasses />} />
        <Route path="/auth" element={<p>Connexion</p>} />
      </Routes>
    </MemoryRouter>,
  );

describe('MyPasses', () => {
  beforeEach(() => {
    authState.loggedIn = true;
    listMyPasses.mockReset().mockResolvedValue([pass()]);
    cancelPass.mockReset();
    resumePassPayment.mockReset();
    toast.mockReset();
  });

  it('shows the active pass, its period and its renewal date', async () => {
    renderPage();
    expect(await screen.findByText('Pass mensuel')).toBeInTheDocument();
    expect(screen.getByText('Actif')).toBeInTheDocument();
    expect(screen.getByText(/Abri Part-Dieu/)).toBeInTheDocument();
    expect(screen.getByText(/Renouvelé automatiquement le 1 décembre 2026/)).toBeInTheDocument();
  });

  it('cancels after confirmation; the pass then ends at the end of the paid period', async () => {
    cancelPass.mockResolvedValue(pass({ auto_renew: false }));
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Résilier' }));
    await user.click(screen.getByRole('button', { name: 'Résilier' }));
    expect(cancelPass).toHaveBeenCalledWith('p1');
    expect(await screen.findByText(/Se termine le 1 décembre 2026, sans renouvellement/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Résilier' })).not.toBeInTheDocument();
  });

  it('offers the pass page when there is none, and a retry on error', async () => {
    listMyPasses.mockRejectedValueOnce(new ApiError(500, 'Serveur indisponible')).mockResolvedValueOnce([]);
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('Serveur indisponible');
    await user.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByRole('link', { name: 'Découvrir les pass' })).toHaveAttribute('href', '/pass');
  });

  it('sends a visitor to the login page', async () => {
    authState.loggedIn = false;
    renderPage();
    expect(await screen.findByText('Connexion')).toBeInTheDocument();
    expect(listMyPasses).not.toHaveBeenCalled();
  });

  it('resumes an abandoned payment with the amount the server gives', async () => {
    listMyPasses.mockResolvedValue([pass({ status: 'pending', starts_at: null, ends_at: null })]);
    resumePassPayment.mockResolvedValue({ client_secret: 'cs_x', publishable_key: 'pk_x', amount: 24.9 });
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Reprendre le paiement' }));
    expect(resumePassPayment).toHaveBeenCalledWith('p1');
    await user.click(await screen.findByRole('button', { name: /Payer 24,90\s€/ }));

    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Paiement reçu' }));
    expect(screen.queryByRole('dialog', { name: 'Paiement' })).not.toBeInTheDocument();
  });

  it('offers another card on a past-due pass, and shows why when the server refuses', async () => {
    listMyPasses.mockResolvedValue([pass({ status: 'past_due' })]);
    resumePassPayment.mockRejectedValue(new ApiError(409, 'Votre paiement est déjà reçu : le pass s’active dans un instant'));
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText(/Réglez-le avec une autre carte/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Régler avec une autre carte' }));
    await vi.waitFor(() =>
      expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: expect.stringMatching(/déjà reçu/) })),
    );
    expect(screen.queryByRole('dialog', { name: 'Paiement' })).not.toBeInTheDocument();
  });

  it('offers no payment on an active pass', async () => {
    renderPage();
    expect(await screen.findByText('Actif')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reprendre le paiement' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Régler avec une autre carte' })).not.toBeInTheDocument();
  });

  it('lot Z — résilier un pass impayé n’annonce ni annulation immédiate ni absence de prélèvement', async () => {
    listMyPasses.mockResolvedValue([pass({ status: 'past_due' })]);
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Résilier' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent(/s’arrête le 1 décembre 2026/);
    expect(dialog).not.toHaveTextContent(/tout de suite/);
    expect(dialog).not.toHaveTextContent(/sans prélèvement/);
  });

  it('lot Z — un pass dont l’accès est coupé ne propose plus « Afficher mon accès »', async () => {
    const future = { starts_at: new Date(Date.now() - 86_400_000).toISOString(), ends_at: new Date(Date.now() + 20 * 86_400_000).toISOString() };
    listMyPasses.mockResolvedValue([pass({ ...future, id: 'p1' }), pass({ ...future, id: 'p2', access_revoked: true })]);
    renderPage();
    expect(await screen.findAllByText('Pass mensuel')).toHaveLength(2);
    expect(screen.getAllByRole('link', { name: 'Afficher mon accès' })).toHaveLength(1);
    expect(screen.getByText(/L’accès au site est suspendu/)).toBeInTheDocument();
  });
});
