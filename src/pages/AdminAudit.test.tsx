import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { AuditLogDTO, AuditLogsDTO } from '@/lib/apiTypes';
import { ApiError } from '@/lib/api';
import AdminAudit from './AdminAudit';

const adminAuditLogs = vi.fn();
const exportAuditLogsCsv = vi.fn();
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
      adminAuditLogs: (...a: unknown[]) => adminAuditLogs(...a),
      exportAuditLogsCsv: (...a: unknown[]) => exportAuditLogsCsv(...a),
    },
  };
});

const log = (over: Partial<AuditLogDTO> = {}): AuditLogDTO => ({
  id: 'l1',
  actor_id: 'u1',
  actor_email: 'proprio@example.com',
  actor_name: 'Alix Martin',
  actor_role: 'owner',
  action: 'concierge.update',
  target_type: 'concierge',
  target_id: 'c1234567-89ab-cdef-0123-456789abcdef',
  metadata: { description: 'Nouveaux horaires' },
  ip: '203.0.113.7',
  created_at: '2026-08-01T10:00:00.000Z',
  ...over,
});

const payload = (over: Partial<AuditLogsDTO> = {}): AuditLogsDTO => ({
  logs: [log()],
  total: 15253,
  limit: 100,
  offset: 0,
  export_limit: 20000,
  ...over,
});

const renderPage = () =>
  render(
    <MemoryRouter>
      <AdminAudit />
    </MemoryRouter>,
  );

describe('AdminAudit', () => {
  beforeEach(() => {
    adminAuditLogs.mockReset();
    exportAuditLogsCsv.mockReset();
    saveBlob.mockReset();
    adminAuditLogs.mockResolvedValue(payload());
    exportAuditLogsCsv.mockResolvedValue(new Blob(['csv']));
  });

  it('permet de filtrer une action que la page ne listait pas', async () => {
    renderPage();
    await screen.findByText('Entrées 1 à 100 sur 15253');

    // `payment.refund` fait partie des dix actions journalisées absentes du
    // sélecteur : elles étaient introuvables, en silence.
    await userEvent.click(screen.getByRole('combobox', { name: 'Action' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Réservation remboursée' }));

    await waitFor(() =>
      expect(adminAuditLogs).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'payment.refund', offset: 0 }),
      ),
    );
  });

  it('filtre par type de cible', async () => {
    renderPage();
    await screen.findByText('Entrées 1 à 100 sur 15253');

    await userEvent.click(screen.getByRole('combobox', { name: 'Type de cible' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Reversement' }));

    await waitFor(() =>
      expect(adminAuditLogs).toHaveBeenCalledWith(
        expect.objectContaining({ target_type: 'payout' }),
      ),
    );
  });

  it('pagine au-delà de la première tranche et revient en page 1 au changement de filtre', async () => {
    renderPage();
    expect(await screen.findByText('Page 1 sur 153')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Page précédente' })).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: 'Page suivante' }));
    await waitFor(() =>
      expect(adminAuditLogs).toHaveBeenCalledWith(expect.objectContaining({ offset: 100 })),
    );

    await userEvent.click(screen.getByRole('combobox', { name: 'Type de cible' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Compte' }));
    await waitFor(() =>
      expect(adminAuditLogs).toHaveBeenCalledWith(
        expect.objectContaining({ target_type: 'user', offset: 0 }),
      ),
    );
  });

  it("affiche le rôle de l'acteur et l'adresse IP", async () => {
    renderPage();
    const row = (await screen.findByText('Alix Martin')).closest('tr') as HTMLElement;

    // La page présentait toute entrée comme une action d'administrateur, et
    // n'affichait nulle part l'IP pourtant enregistrée à chaque écriture.
    expect(within(row).getByText('Propriétaire')).toBeInTheDocument();
    expect(within(row).getByText('203.0.113.7')).toBeInTheDocument();
  });

  it('affiche les métadonnées en tableau, que le résumé jetait', async () => {
    adminAuditLogs.mockResolvedValue(
      payload({
        logs: [
          log({
            action: 'payout.run',
            metadata: { created: 2, payout_ids: ['bdb87325-1f19', '0a1b2c3d-4e5f'] },
          }),
        ],
      }),
    );
    renderPage();

    expect(await screen.findByText(/lots : bdb87325, 0a1b2c3d/)).toBeInTheDocument();
  });

  it('transmet une date de fin inclusive et reprend les filtres dans l’export', async () => {
    renderPage();
    await screen.findByLabelText('Au');

    await userEvent.type(screen.getByLabelText('Au'), '2026-08-31');
    await waitFor(() =>
      expect(adminAuditLogs).toHaveBeenCalledWith(
        expect.objectContaining({ to: '2026-08-31T23:59:59.999Z' }),
      ),
    );

    await userEvent.click(screen.getByRole('button', { name: /Exporter CSV/i }));
    await waitFor(() =>
      expect(exportAuditLogsCsv).toHaveBeenCalledWith(
        expect.objectContaining({ to: '2026-08-31T23:59:59.999Z' }),
      ),
    );
    expect(saveBlob).toHaveBeenCalledWith(expect.anything(), 'journal-audit.csv');
  });

  it('annonce le plafond quand l’export serait tronqué', async () => {
    adminAuditLogs.mockResolvedValue(payload({ total: 25000 }));
    renderPage();
    // Livrer à un auditeur un CSV tronqué sans le dire est pire que pas d'export.
    // `toLocaleString('fr-FR')` insère une espace insécable étroite, que
    // Testing Library normalise en espace simple.
    expect(
      await screen.findByText(/plafonné aux 20\s?000 entrées les plus récentes/),
    ).toBeInTheDocument();
  });

  it('ne mentionne pas de plafond quand tout tient dans l’export', async () => {
    adminAuditLogs.mockResolvedValue(payload({ total: 120 }));
    renderPage();
    await screen.findByText('Entrées 1 à 100 sur 120');
    expect(screen.queryByText(/plafonné/)).not.toBeInTheDocument();
  });

  it('affiche une erreur exploitable plutôt qu’un tableau vide', async () => {
    adminAuditLogs.mockRejectedValue(new ApiError(503, 'Service indisponible'));
    renderPage();

    // Un toast fugace laissait un journal en échec indiscernable d'un journal vide.
    expect(await screen.findByText('Service indisponible')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Réessayer/i })).toBeInTheDocument();
  });

  it('distingue un journal vide d’un filtre sans résultat', async () => {
    adminAuditLogs.mockResolvedValue(payload({ logs: [], total: 0 }));
    renderPage();
    expect(await screen.findByText('Aucune action enregistrée.')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('combobox', { name: 'Type de cible' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Litige' }));

    expect(
      await screen.findByText('Aucune entrée ne correspond à ces filtres.'),
    ).toBeInTheDocument();
  });
});
