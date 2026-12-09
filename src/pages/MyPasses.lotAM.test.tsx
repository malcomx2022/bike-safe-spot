import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { PassDTO, PassWithdrawalDTO } from '@/lib/apiTypes';
import { ApiError } from '@/lib/api';
import MyPasses from './MyPasses';

// Lot AM (D4) : bouton de rétractation (directive 2023/2673), confirmation, message selon le serveur.
const listMyPasses = vi.fn();
const withdrawPass = vi.fn();
const toast = vi.fn();

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'u1', email: 'c@example.com', role: 'cyclist' }, userRole: 'cyclist', loading: false, signOut: vi.fn() }),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    api: {
      listMyPasses: (...a: unknown[]) => listMyPasses(...a),
      withdrawPass: (...a: unknown[]) => withdrawPass(...a),
      cancelPass: vi.fn(),
      resumePassPayment: vi.fn(),
    },
  };
});

const withdrawal = (over: Partial<PassWithdrawalDTO> = {}): PassWithdrawalDTO => ({
  ends_at: '2026-12-15T09:00:00.000Z',
  immediate_start: true,
  withdrawn_at: null,
  kind: null,
  available: 'withdrawal',
  ...over,
});
const pass = (over: Partial<PassDTO> = {}): PassDTO => ({
  id: 'p1',
  status: 'active',
  auto_renew: true,
  starts_at: '2026-12-01T09:00:00.000Z',
  ends_at: '2026-12-31T09:00:00.000Z',
  created_at: '2026-12-01T09:00:00.000Z',
  plan: { code: 'monthly', name: 'Pass mensuel', duration_days: 30 },
  concierge_services: { id: 'c1', name: 'Abri Part-Dieu', address: '1 rue Test', city: 'Lyon' },
  withdrawal: withdrawal(),
  ...over,
});

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/passes']}>
      <Routes>
        <Route path="/passes" element={<MyPasses />} />
      </Routes>
    </MemoryRouter>,
  );

describe('Mes pass — rétractation (lot AM)', () => {
  beforeEach(() => {
    listMyPasses.mockReset();
    withdrawPass.mockReset();
    toast.mockReset();
  });

  it('nomme la fonction, rappelle le délai, confirme, puis dit les montants renvoyés par le serveur', async () => {
    listMyPasses.mockResolvedValue([pass()]);
    withdrawPass.mockResolvedValue({
      pass: pass({ status: 'cancelled', auto_renew: false, withdrawal: withdrawal({ withdrawn_at: '2026-12-03T09:00:00.000Z', kind: 'withdrawal', available: null }) }),
      kind: 'withdrawal',
      refunded: 22.41,
      retained: 2.49,
    });
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByText(/Délai de rétractation : jusqu’au 15 décembre 2026/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Se rétracter du contrat ici' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/moins la part déjà écoulée/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Confirmer la rétractation' }));

    expect(withdrawPass).toHaveBeenCalledWith('p1');
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Rétractation enregistrée', description: expect.stringMatching(/22,41\s€ vous sont remboursés.*2,49\s€ sont conservés/) }),
    );
    expect(await screen.findByText('Résilié')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Se rétracter du contrat ici' })).toBeNull();
  });

  it('propose la résiliation immédiate d’un pass annuel reconduit sans rappel (L215-1)', async () => {
    listMyPasses.mockResolvedValue([pass({ plan: { code: 'yearly', name: 'Pass annuel', duration_days: 365 }, withdrawal: withdrawal({ available: 'termination' }) })]);
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Résilier sans attendre' }));
    expect(within(await screen.findByRole('alertdialog')).getByText(/sans que le rappel de reconduction vous parvienne/)).toBeInTheDocument();
    expect(screen.queryByText(/Délai de rétractation/)).toBeNull();
  });

  it('hors délai : aucun bouton de rétractation ; une demande interrompue se termine ; une erreur s’affiche', async () => {
    listMyPasses.mockResolvedValue([
      pass({ withdrawal: withdrawal({ available: null }) }),
      pass({ id: 'p2', withdrawal: withdrawal({ withdrawn_at: '2026-12-03T09:00:00.000Z', kind: 'withdrawal', available: 'withdrawal' }) }),
    ]);
    withdrawPass.mockRejectedValue(new ApiError(502, "L'abonnement n'a pas pu être arrêté chez Stripe : réessayez dans un instant, votre demande est enregistrée"));
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findAllByRole('button', { name: 'Résilier' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Se rétracter du contrat ici' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Terminer ma rétractation' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Confirmer la rétractation' }));
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'destructive', description: expect.stringMatching(/réessayez/) }));
  });
});
