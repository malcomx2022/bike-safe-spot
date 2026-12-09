import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { AdminConciergeDTO, AdminConciergesDTO } from '@/lib/apiTypes';
import { ApiError } from '@/lib/api';
import AdminConcierges from './AdminConcierges';

const listConciergesAdmin = vi.fn();
const approveConcierge = vi.fn();
const rejectConcierge = vi.fn();
const resubmitConcierge = vi.fn();

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'a1', email: 'admin@example.com', role: 'admin' },
    userRole: 'admin',
    loading: false,
    signOut: vi.fn(),
  }),
}));
vi.mock('@/hooks/useApprovalStream', () => ({ useApprovalStream: () => {} }));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    assetUrl: (p: string) => p,
    api: {
      listConciergesAdmin: (...a: unknown[]) => listConciergesAdmin(...a),
      approveConcierge: (...a: unknown[]) => approveConcierge(...a),
      rejectConcierge: (...a: unknown[]) => rejectConcierge(...a),
      resubmitConcierge: (...a: unknown[]) => resubmitConcierge(...a),
      listSanctions: () => Promise.resolve({ window_days: 90, sites: [] }),
    },
  };
});

const concierge = (over: Partial<AdminConciergeDTO> = {}): AdminConciergeDTO => ({
  id: 'c1',
  owner_id: 'o1',
  name: 'Abri du Marché',
  description: 'Cour fermée',
  address: '4 rue des Halles',
  city: 'Lyon',
  postal_code: '69001',
  latitude: 45.76,
  longitude: 4.83,
  hourly_rate: 2,
  daily_rate: 15,
  weekly_rate: null,
  monthly_rate: null,
  cancellation_cutoff_hours: 24,
  cancellation_fee_rate: 0.2,
  capacity: 6,
  available_capacity: 6,
  amenities: ['Vidéosurveillance'],
  images: [],
  is_active: true,
  approval_status: 'pending',
  approved_at: null,
  approved_by: null,
  rejection_reason: null,
  created_at: '2026-08-01T10:00:00.000Z',
  updated_at: '2026-08-01T10:00:00.000Z',
  profiles: { id: 'o1', email: 'camille@example.com', full_name: 'Camille Durand', phone: null },
  ...over,
});

const payload = (over: Partial<AdminConciergesDTO> = {}): AdminConciergesDTO => ({
  concierges: [concierge()],
  total: 1,
  limit: 20,
  offset: 0,
  counts: { pending: 1, approved: 4, rejected: 2 },
  ...over,
});

const renderPage = () =>
  render(
    <MemoryRouter>
      <AdminConcierges />
    </MemoryRouter>,
  );

describe('AdminConcierges', () => {
  beforeEach(() => {
    listConciergesAdmin.mockReset();
    approveConcierge.mockReset();
    rejectConcierge.mockReset();
    resubmitConcierge.mockReset();
    listConciergesAdmin.mockResolvedValue(payload());
    approveConcierge.mockResolvedValue({});
    rejectConcierge.mockResolvedValue({});
    resubmitConcierge.mockResolvedValue({});
  });

  it('affiche le propriétaire sans faire planter la page', async () => {
    renderPage();
    // La page lisait `profiles.full_name` sur une réponse qui ne contenait pas
    // ce champ : elle rendait un écran entièrement blanc.
    expect(await screen.findByText(/Camille Durand/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'camille@example.com' })).toHaveAttribute(
      'href',
      'mailto:camille@example.com',
    );
  });

  it('survit à une fiche sans propriétaire', async () => {
    listConciergesAdmin.mockResolvedValue(payload({ concierges: [concierge({ profiles: null })] }));
    renderPage();
    // Un compte effacé (RGPD) n'a plus de profil : la page doit le dire, pas
    // planter — c'est exactement ce qui la rendait blanche.
    expect(await screen.findByText(/Compte supprimé/)).toBeInTheDocument();
    expect(screen.getByText('Abri du Marché')).toBeInTheDocument();
  });

  it('ouvre la file sur les fiches en attente et filtre au clic sur un compteur', async () => {
    renderPage();
    await waitFor(() =>
      expect(listConciergesAdmin).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'pending', offset: 0 }),
      ),
    );

    await userEvent.click(screen.getByRole('button', { name: /Approuvées/ }));
    await waitFor(() =>
      expect(listConciergesAdmin).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'approved' }),
      ),
    );

    // « Toutes » ne doit pas transmettre de statut du tout.
    await userEvent.click(screen.getByRole('button', { name: /Toutes/ }));
    await waitFor(() =>
      expect(listConciergesAdmin).toHaveBeenCalledWith(
        expect.objectContaining({ status: undefined }),
      ),
    );
  });

  it('recherche par nom ou ville', async () => {
    renderPage();
    await screen.findByLabelText('Rechercher');
    await userEvent.type(screen.getByLabelText('Rechercher'), 'Lyon');
    await waitFor(
      () =>
        expect(listConciergesAdmin).toHaveBeenCalledWith(
          expect.objectContaining({ q: 'Lyon', offset: 0 }),
        ),
      { timeout: 2000 },
    );
  });

  it('ne reporte pas le motif de refus d’une fiche à la suivante', async () => {
    listConciergesAdmin.mockResolvedValue(
      payload({
        concierges: [concierge(), concierge({ id: 'c2', name: 'Abri Bellecour' })],
        total: 2,
      }),
    );
    renderPage();
    await screen.findByText('Abri du Marché');

    const [first, second] = screen.getAllByRole('button', { name: /Refuser/ });
    await userEvent.click(first);
    await userEvent.type(screen.getByLabelText(/Motif du refus/), 'Adresse incomplète, sans numéro');
    await userEvent.click(screen.getByRole('button', { name: 'Annuler' }));

    // Le motif survivait à la fermeture : la fiche suivante s'ouvrait avec le
    // motif de la précédente, prêt à être confirmé d'un clic.
    await userEvent.click(second);
    expect(await screen.findByLabelText(/Motif du refus/)).toHaveValue('');
  });

  it('exige un motif d’au moins dix caractères', async () => {
    renderPage();
    await screen.findByText('Abri du Marché');
    await userEvent.click(screen.getByRole('button', { name: /Refuser/ }));

    const confirm = screen.getByRole('button', { name: /Confirmer le refus/ });
    expect(confirm).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/Motif du refus/), 'Trop court');
    expect(confirm).toBeEnabled();

    await userEvent.click(confirm);
    await waitFor(() => expect(rejectConcierge).toHaveBeenCalledWith('c1', 'Trop court'));
  });

  it('signale une fiche hors ligne et des coordonnées manquantes', async () => {
    listConciergesAdmin.mockResolvedValue(
      payload({
        concierges: [
          concierge({ approval_status: 'approved', is_active: false, latitude: null, longitude: null }),
        ],
      }),
    );
    renderPage();

    // Une fiche approuvée mais désactivée s'affichait comme visible des cyclistes.
    expect(await screen.findByText('Hors ligne')).toBeInTheDocument();
    expect(screen.getByText(/ne peut pas être placée sur la carte/)).toBeInTheDocument();
  });

  it('permet de remettre une fiche refusée en file', async () => {
    listConciergesAdmin.mockResolvedValue(
      payload({
        concierges: [
          concierge({ approval_status: 'rejected', rejection_reason: 'Photos illisibles' }),
        ],
      }),
    );
    renderPage();

    expect(await screen.findByText('Photos illisibles')).toBeInTheDocument();
    // La route existait et autorisait l'admin ; aucun bouton ne l'appelait.
    await userEvent.click(screen.getByRole('button', { name: /Remettre en file/ }));
    await waitFor(() => expect(resubmitConcierge).toHaveBeenCalledWith('c1'));
  });

  it('Lot AI (F4) : une fiche fermée a son onglet et n’offre aucune décision', async () => {
    listConciergesAdmin.mockResolvedValue(
      payload({
        concierges: [concierge({ name: 'Site fermé', deleted_at: '2026-09-01T10:00:00.000Z' })],
        counts: { pending: 0, approved: 4, rejected: 2, closed: 1 },
      }),
    );
    renderPage();
    expect(await screen.findByText('Fermée')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approuver/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Refuser/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /Fermées/ }));
    await waitFor(() =>
      expect(listConciergesAdmin).toHaveBeenCalledWith(expect.objectContaining({ status: 'closed' })),
    );
  });

  it('affiche les photos envoyées par le propriétaire', async () => {
    listConciergesAdmin.mockResolvedValue(
      payload({ concierges: [concierge({ images: ['/uploads/a.jpg', '/uploads/b.jpg'] })] }),
    );
    renderPage();
    // On approuvait sans jamais voir ce que verront les cyclistes.
    const photos = await screen.findAllByAltText(/Photo de Abri du Marché/);
    expect(photos).toHaveLength(2);
  });

  it('n’agit que sur la fiche cliquée', async () => {
    let resolve!: () => void;
    approveConcierge.mockImplementation(() => new Promise<void>((r) => { resolve = r; }));
    listConciergesAdmin.mockResolvedValue(
      payload({ concierges: [concierge(), concierge({ id: 'c2', name: 'Abri Bellecour' })], total: 2 }),
    );
    renderPage();
    await screen.findByText('Abri Bellecour');

    const cards = screen.getAllByRole('button', { name: /Approuver/ });
    await userEvent.click(cards[0]);
    // Un unique drapeau `processing` désactivait et faisait tourner le spinner
    // de toutes les cartes à la fois.
    await waitFor(() => expect(cards[0]).toBeDisabled());
    expect(cards[1]).toBeEnabled();
    resolve();
  });

  it('affiche une erreur exploitable plutôt qu’une file vide', async () => {
    listConciergesAdmin.mockRejectedValue(new ApiError(503, 'Service indisponible'));
    renderPage();

    // L'échec se lisait « Aucune conciergerie » : indiscernable d'une file vide.
    expect(await screen.findByText('Service indisponible')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Réessayer/i })).toBeInTheDocument();
  });

  it('pagine au-delà de la première page', async () => {
    listConciergesAdmin.mockResolvedValue(payload({ total: 45 }));
    renderPage();
    expect(await screen.findByText('Page 1 sur 3')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Page suivante' }));
    await waitFor(() =>
      expect(listConciergesAdmin).toHaveBeenCalledWith(expect.objectContaining({ offset: 20 })),
    );
  });

  it('distingue une file vide d’un filtre sans résultat', async () => {
    listConciergesAdmin.mockResolvedValue(payload({ concierges: [], total: 0 }));
    renderPage();
    const empty = await screen.findByText(/Aucune fiche ne correspond à ce filtre/);
    expect(empty).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /Toutes/ }));
    expect(
      await screen.findByText(/Aucune fiche n’a encore été soumise/),
    ).toBeInTheDocument();
  });

  it('affiche les compteurs par statut renvoyés par le serveur', async () => {
    renderPage();
    const approved = (await screen.findByText('Approuvées')).closest('div')!;
    // Les compteurs venaient d'un filtre côté client sur la liste chargée ;
    // bornée à une page, elle ne peut plus les fournir.
    expect(within(approved.parentElement as HTMLElement).getByText('4')).toBeInTheDocument();
  });
});
