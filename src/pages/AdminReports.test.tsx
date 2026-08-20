import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { AdminReportDTO } from '@/lib/apiTypes';
import { ApiError } from '@/lib/api';
import AdminReports from './AdminReports';

const adminReports = vi.fn();
const exportReportsCsv = vi.fn();
const saveBlob = vi.fn();

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'a1', email: 'admin@example.com', role: 'admin' },
    userRole: 'admin',
    loading: false,
    signOut: vi.fn(),
  }),
}));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    saveBlob: (...a: unknown[]) => saveBlob(...a),
    api: {
      adminReports: (...a: unknown[]) => adminReports(...a),
      exportReportsCsv: (...a: unknown[]) => exportReportsCsv(...a),
    },
  };
});

// Recharts mesure son conteneur ; jsdom rapporte 0×0 et ne rend alors aucun SVG.
// Le test porte sur les données et le cadrage, pas sur le tracé.
vi.mock('recharts', async () => {
  const actual = await vi.importActual<typeof import('recharts')>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: React.ReactNode }) => (
      <div style={{ width: 600, height: 300 }}>{children}</div>
    ),
  };
});

const report = (over: Partial<AdminReportDTO> = {}): AdminReportDTO => ({
  months: 6,
  period_start: '2026-03-01T00:00:00.000Z',
  monthly: [
    { month: '2026-03', gmv: 100, commission: 20, payouts: 60, reservations: 4 },
    { month: '2026-04', gmv: 250, commission: 50, payouts: 90, reservations: 9 },
  ],
  reservations_by_status: { confirmed: 9, cancelled: 2 },
  disputes_by_status: { open: 3, resolved: 1 },
  top_concierges: [{ concierge_id: 'cs1', name: 'Conciergerie A', revenue: 1234.5 }],
  totals: { gmv: 350, commission: 70, owner_net: 280, paid_out: 150, refunded_count: 2 },
  ...over,
});

const renderPage = () =>
  render(
    <MemoryRouter>
      <AdminReports />
    </MemoryRouter>,
  );

describe('AdminReports', () => {
  beforeEach(() => {
    adminReports.mockReset();
    exportReportsCsv.mockReset();
    saveBlob.mockReset();
    adminReports.mockResolvedValue(report());
    exportReportsCsv.mockResolvedValue(new Blob(['csv']));
  });

  it('redemande le rapport avec la nouvelle période', async () => {
    renderPage();
    await screen.findByText('Volume (GMV)');
    expect(adminReports).toHaveBeenCalledWith(6);

    await userEvent.click(screen.getByRole('combobox', { name: 'Période' }));
    await userEvent.click(await screen.findByRole('option', { name: '12 derniers mois' }));

    expect(adminReports).toHaveBeenCalledWith(12);
  });

  it('annonce que toutes les valeurs portent sur la période', async () => {
    renderPage();
    // Les tuiles portaient sur toute la base quelle que soit la période choisie.
    expect(
      await screen.findByText(/Toutes les valeurs de cette page portent sur les 6 derniers mois/),
    ).toBeInTheDocument();
    expect(screen.getByText(/depuis le 1 mars 2026/)).toBeInTheDocument();
  });

  it('affiche les litiges par statut, jusqu’ici transmis mais jamais rendus', async () => {
    renderPage();
    const card = (await screen.findByText('Litiges par statut')).closest('.rounded-lg')!;
    expect(within(card as HTMLElement).getByText('Ouvert')).toBeInTheDocument();
    expect(within(card as HTMLElement).getByText('3')).toBeInTheDocument();
    expect(within(card as HTMLElement).getByText('Résolu')).toBeInTheDocument();
  });

  it('formate les montants en français', async () => {
    renderPage();
    // `eur()` rendait « 1234.50 € », sans séparateur de milliers ni virgule
    // décimale. `Intl` sépare par une espace fine insécable, que le normaliseur
    // de Testing Library ramène à une espace ASCII : le motif doit tolérer les deux.
    expect(await screen.findByText(/^1\s?234,50\s?€$/)).toBeInTheDocument();
  });

  it('exporte la période affichée', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /Exporter CSV/i }));

    expect(exportReportsCsv).toHaveBeenCalledWith(6);
    expect(saveBlob).toHaveBeenCalledWith(expect.anything(), 'reporting-6-mois.csv');
  });

  it('affiche une erreur exploitable plutôt qu’une page blanche', async () => {
    adminReports.mockRejectedValue(new ApiError(503, 'Service indisponible'));
    renderPage();

    expect(await screen.findByText('Service indisponible')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Réessayer/i })).toBeInTheDocument();
  });
});
