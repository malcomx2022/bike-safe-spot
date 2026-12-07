import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { OwnerStats as OwnerStatsDTO } from '@/lib/apiTypes';
import { ApiError } from '@/lib/api';
import OwnerStats from './OwnerStats';

const ownerStats = vi.fn();
const navigate = vi.fn();

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'o1', email: 'owner@example.com', role: 'owner' },
    userRole: 'owner',
    loading: false,
    signOut: vi.fn(),
  }),
}));
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return { ...actual, useNavigate: () => navigate };
});
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, api: { ownerStats: (...a: unknown[]) => ownerStats(...a) } };
});
// Recharts mesure son conteneur : en jsdom la largeur est nulle et rien ne rend.
vi.mock('recharts', async () => {
  const actual = await vi.importActual<typeof import('recharts')>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: React.ReactNode }) => (
      <div style={{ width: 600, height: 300 }}>{children}</div>
    ),
  };
});

const payload = (over: Partial<OwnerStatsDTO> = {}): OwnerStatsDTO => ({
  months: 6,
  period_start: '2026-03-01T00:00:00.000Z',
  monthly: [
    { month: '2026-07', revenue: 1234.5, reservations: 3 },
    { month: '2026-08', revenue: 2.4, reservations: 1 },
  ],
  reservations_by_status: { completed: 3, cancelled: 1 },
  per_concierge: [
    { concierge_id: 'c1', name: 'Abri Part-Dieu', revenue: 2.4, gross: 4 },
  ],
  upcoming_count: 2,
  next_reservations: [
    {
      concierge_id: 'c1',
      concierge_name: 'Abri Part-Dieu',
      start_date: '2026-09-01T10:00:00.000Z',
      status: 'confirmed',
    },
  ],
  totals: {
    concierges: 1,
    reservations_total: 4,
    gmv: 3,
    net_earned: 1236.9,
    paid_out: 9.2,
    refunded: 6.8,
  },
  balance: { pending_payout: 3.4 },
  ...over,
});

const renderPage = () =>
  render(
    <MemoryRouter>
      <OwnerStats />
    </MemoryRouter>,
  );

const tile = (label: string) =>
  (screen.getByText(label).closest('div')!.parentElement as HTMLElement);

describe('OwnerStats', () => {
  beforeEach(() => {
    ownerStats.mockReset();
    navigate.mockReset();
    ownerStats.mockResolvedValue(payload());
  });

  it('recharge les KPI quand la période change', async () => {
    renderPage();
    await waitFor(() => expect(ownerStats).toHaveBeenCalledWith(6));

    await userEvent.click(screen.getByRole('combobox', { name: 'Période' }));
    await userEvent.click(await screen.findByRole('option', { name: '3 derniers mois' }));
    // Le sélecteur ne bornait que les courbes : les KPI restaient cumulés.
    await waitFor(() => expect(ownerStats).toHaveBeenCalledWith(3));
  });

  it("ignore la réponse tardive d'une période déjà quittée (Lot O)", async () => {
    let resolveSlow: (v: OwnerStatsDTO) => void = () => {};
    ownerStats.mockImplementation((m: number) => {
      if (m === 3) return new Promise<OwnerStatsDTO>((r) => { resolveSlow = r; });
      if (m === 12) {
        return Promise.resolve(payload({
          months: 12,
          per_concierge: [{ concierge_id: 'c2', name: 'Abri Douze Mois', revenue: 1, gross: 2 }],
        }));
      }
      return Promise.resolve(payload());
    });
    renderPage();
    await screen.findByRole('button', { name: /Abri Part-Dieu/ });

    await userEvent.click(screen.getByRole('combobox', { name: 'Période' }));
    await userEvent.click(await screen.findByRole('option', { name: '3 derniers mois' }));
    await waitFor(() => expect(ownerStats).toHaveBeenCalledWith(3));
    await userEvent.click(screen.getByRole('combobox', { name: 'Période' }));
    await userEvent.click(await screen.findByRole('option', { name: '12 derniers mois' }));
    expect(await screen.findByRole('button', { name: /Abri Douze Mois/ })).toBeInTheDocument();

    // La réponse des 3 mois arrive après : elle ne remplace pas la vue affichée.
    resolveSlow(payload({
      months: 3,
      per_concierge: [{ concierge_id: 'c3', name: 'Abri Trois Mois', revenue: 1, gross: 2 }],
    }));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole('button', { name: /Abri Trois Mois/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Abri Douze Mois/ })).toBeInTheDocument();
  });

  it('annonce le périmètre de chaque indicateur', async () => {
    renderPage();
    await screen.findByText('Revenu net');
    // Un KPI cumulé au-dessus d'une courbe bornée n'était signalé nulle part.
    expect(within(tile('Revenu net')).getByText(/6 derniers mois/)).toBeInTheDocument();
    expect(within(tile('Reste à verser')).getByText('à ce jour')).toBeInTheDocument();
  });

  it('signale les remboursements exclus du revenu net', async () => {
    renderPage();
    await screen.findByText('Revenu net');
    expect(within(tile('Revenu net')).getByText(/hors 6,80\s?€ remboursés/)).toBeInTheDocument();
  });

  it('affiche le solde dû, et non une soustraction', async () => {
    renderPage();
    await screen.findByText('Reste à verser');
    // `max(0, net_earned - paid_out)` valait 0 € alors que 3,40 € restaient dus.
    expect(within(tile('Reste à verser')).getByText(/^3,40/)).toBeInTheDocument();
  });

  it('montre le net par conciergerie, le brut en second plan', async () => {
    renderPage();
    const line = await screen.findByRole('button', { name: /Abri Part-Dieu/ });
    expect(within(line).getByText(/^2,40/)).toBeInTheDocument();
    // La carte affichait le brut encaissé sous le mot « Revenu ».
    expect(within(line).getByText(/4,00\s?€ encaissés/)).toBeInTheDocument();
  });

  it('ouvre les revenus filtrés sur la conciergerie cliquée', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /Abri Part-Dieu/ }));
    expect(navigate).toHaveBeenCalledWith(
      '/owner/commissions?concierge=c1&nom=Abri%20Part-Dieu',
    );
  });

  it('formate les montants en français', async () => {
    renderPage();
    // `toFixed(2)` rendait « 1236.90 € », sans séparateur de milliers.
    expect(await screen.findByText(/^1\s?236,90\s?€$/)).toBeInTheDocument();
  });

  it('affiche une erreur exploitable plutôt qu’une page vide', async () => {
    ownerStats.mockRejectedValue(new ApiError(503, 'Service indisponible'));
    renderPage();

    // `if (!stats) return null` ne laissait ni titre, ni menu, ni message.
    expect(await screen.findByText('Service indisponible')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Réessayer/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Statistiques' })).toBeInTheDocument();
  });

  it('réessaie sur demande', async () => {
    // `mockRejectedValueOnce` ne suffit pas : React monte l'effet deux fois en
    // développement, le second appel réussissait et effaçait l'erreur seul.
    ownerStats.mockRejectedValue(new ApiError(503, 'Service indisponible'));
    renderPage();
    const retry = await screen.findByRole('button', { name: /Réessayer/i });

    ownerStats.mockResolvedValue(payload());
    await userEvent.click(retry);
    expect(await screen.findByText('Revenu net')).toBeInTheDocument();
  });
});
