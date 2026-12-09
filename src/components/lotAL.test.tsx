import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ApiError } from '@/lib/api';
import HostStatusBadge from './HostStatusBadge';
import ReportContentButton from './ReportContentButton';
import InsuranceCard from './InsuranceCard';
import HostInfoCard from './HostInfoCard';
import AdminCompliance from '@/pages/AdminCompliance';
import RankingCriteria from '@/pages/RankingCriteria';
import { HOST_STATUS_NOTES } from '@/lib/hostStatus';
import { INSURANCE_MINIMUMS_TEXT } from '@/lib/insurance';

const auth = vi.hoisted(() => ({ current: { user: null as unknown, userRole: null as string | null, loading: false } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth.current }));

const toast = vi.fn();
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));

const mocks = vi.hoisted(() => ({
  reportContent: vi.fn(),
  listMyInsurance: vi.fn(),
  submitInsurance: vi.fn(),
  getHostInfo: vi.fn(),
  updateHostInfo: vi.fn(),
  listContentReports: vi.fn(),
  decideContentReport: vi.fn(),
  listInsuranceQueue: vi.fn(),
}));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, api: mocks };
});
vi.mock('@/components/Navigation', () => ({ default: () => <nav aria-label="Navigation principale" /> }));

beforeEach(() => {
  vi.clearAllMocks();
  auth.current = { user: null, userRole: null, loading: false };
});

describe('Lot AL — qualité de l’hôte (D3)', () => {
  it('fiche : la mention dit si le droit de la consommation s’applique', () => {
    const { rerender } = render(<HostStatusBadge status="individual" withNote />);
    expect(screen.getByText('Hôte particulier')).toBeInTheDocument();
    expect(screen.getByText(HOST_STATUS_NOTES.individual)).toBeInTheDocument();
    expect(HOST_STATUS_NOTES.individual).toMatch(/ne s'appliquent pas/);
    rerender(<HostStatusBadge status="professional" withNote />);
    expect(screen.getByText('Hôte professionnel')).toBeInTheDocument();
    rerender(<HostStatusBadge status={null} />);
    expect(screen.queryByText(/Hôte /)).not.toBeInTheDocument();
  });

  it('carte de l’hôte : erreur de chargement ⇒ Réessayer ; enregistrement d’un particulier', async () => {
    mocks.getHostInfo.mockRejectedValueOnce(new ApiError(503, 'Service indisponible'));
    const empty = { host_status: null, legal_name: null, siret: null, vat_number: null, birth_date: null, tax_address: null, tax_id: null, updated_at: null, complete: false };
    mocks.getHostInfo.mockResolvedValue(empty);
    mocks.updateHostInfo.mockResolvedValue({ ...empty, host_status: 'individual', birth_date: '1990-05-14', tax_id: '1234567890123', tax_address: '8 avenue Test, Lyon', complete: true });
    render(<HostInfoCard />);
    expect(await screen.findByText('Service indisponible')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    await userEvent.click(await screen.findByLabelText('à titre de particulier'));
    await userEvent.type(screen.getByLabelText('Date de naissance'), '1990-05-14');
    await userEvent.type(screen.getByLabelText('Numéro fiscal (NIF)'), '1234567890123');
    await userEvent.type(screen.getByLabelText('Adresse de résidence'), '8 avenue Test, Lyon');
    await userEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(mocks.updateHostInfo).toHaveBeenCalledWith({ host_status: 'individual', birth_date: '1990-05-14', tax_id: '1234567890123', tax_address: '8 avenue Test, Lyon' });
    expect(await screen.findByText('Complet')).toBeInTheDocument();
  });
});

describe('Lot AL — assurance de l’hôte (D1)', () => {
  it('annonce les montants exigés et n’envoie rien sans attestation cochée', async () => {
    mocks.listMyInsurance.mockResolvedValue({ certificates: [], current_id: null });
    render(<InsuranceCard />);
    expect(await screen.findByText(INSURANCE_MINIMUMS_TEXT.replace(/\s+/g, ' '))).toBeInTheDocument();
    expect(screen.getByText('À fournir')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Assureur'), 'Assureur Test');
    await userEvent.type(screen.getByLabelText('N° de police'), 'POL-1');
    await userEvent.type(screen.getByLabelText('Valable jusqu’au'), '2030-01-01');
    await userEvent.upload(screen.getByLabelText(/Attestation \(PDF/), new File(['%PDF-1.4'], 'a.pdf', { type: 'application/pdf' }));
    const send = screen.getByRole('button', { name: 'Envoyer l’attestation' });
    expect(send).toBeDisabled();
    await userEvent.click(screen.getByLabelText(/J’atteste/));
    expect(send).toBeEnabled();
  });

  it('montre le motif d’un refus', async () => {
    mocks.listMyInsurance.mockResolvedValue({
      certificates: [{ id: 'i1', insurer: 'X', policy_number: 'P', valid_until: '2030-01-01', status: 'rejected', rejection_reason: 'Illisible', reviewed_at: null, has_file: true, created_at: '2026-12-01T00:00:00Z' }],
      current_id: null,
    });
    render(<InsuranceCard />);
    expect(await screen.findByText(/Motif du refus : Illisible/)).toBeInTheDocument();
  });
});

describe('Lot AL — signalement (DSA)', () => {
  it('sans compte : email exigé ; la saisie reste après un refus', async () => {
    mocks.reportContent.mockRejectedValueOnce(new ApiError(409, 'Vous avez déjà signalé ce contenu'));
    render(<ReportContentButton targetType="concierge" targetId="c1" label="Signaler cette fiche" />);
    await userEvent.click(screen.getByRole('button', { name: /Signaler cette fiche/ }));
    await userEvent.type(screen.getByLabelText('Ce qui pose problème'), 'Photos sans rapport avec le lieu');
    const send = screen.getByRole('button', { name: 'Envoyer le signalement' });
    expect(send).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/Votre email/), 'a@b.fr');
    await userEvent.click(send);
    expect(mocks.reportContent).toHaveBeenCalledWith({ target_type: 'concierge', target_id: 'c1', category: 'misleading', description: 'Photos sans rapport avec le lieu', email: 'a@b.fr' });
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'destructive', description: 'Vous avez déjà signalé ce contenu' }));
    expect(screen.getByLabelText('Ce qui pose problème')).toHaveValue('Photos sans rapport avec le lieu');
  });

  it('avec un compte : pas d’email ; succès lu sur la réponse', async () => {
    auth.current = { user: { id: 'u1' }, userRole: 'cyclist', loading: false };
    mocks.reportContent.mockResolvedValue({ id: 'r1', status: 'open' });
    render(<ReportContentButton targetType="review" targetId="v1" label="Signaler cet avis" />);
    await userEvent.click(screen.getByRole('button', { name: /Signaler cet avis/ }));
    expect(screen.queryByLabelText(/Votre email/)).not.toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Motif'), 'offensive');
    await userEvent.type(screen.getByLabelText('Ce qui pose problème'), 'Propos injurieux envers l’hôte');
    await userEvent.click(screen.getByRole('button', { name: 'Envoyer le signalement' }));
    expect(mocks.reportContent).toHaveBeenCalledWith(expect.objectContaining({ target_type: 'review', category: 'offensive' }));
    expect(await screen.findByText('Signalement envoyé, merci.')).toBeInTheDocument();
  });
});

describe('Lot AL — page admin Conformité', () => {
  it('décision motivée exigée, puis rechargement de la file', async () => {
    mocks.listContentReports.mockResolvedValue({
      reports: [{ id: 'r1', target_type: 'review', target_id: 'v1', category: 'offensive', description: 'Insultes', status: 'open', decision: null, decided_at: null, created_at: '2026-12-01T10:00:00Z', from_account: false, target: { comment: 'Nul', rating: 1 } }],
      total: 1,
      limit: 20,
      offset: 0,
      counts: { open: 1 },
    });
    mocks.decideContentReport.mockResolvedValue({ id: 'r1', status: 'actioned' });
    render(<MemoryRouter><AdminCompliance /></MemoryRouter>);
    expect(screen.getByRole('heading', { level: 1, name: 'Conformité' })).toBeInTheDocument();
    expect(await screen.findByText(/« Nul » — 1\/5/)).toBeInTheDocument();
    expect(screen.getByText(/sans compte/)).toBeInTheDocument();
    const act = screen.getByRole('button', { name: 'Prendre une mesure' });
    expect(act).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/Décision motivée/), 'Avis retiré : propos injurieux');
    await userEvent.click(act);
    expect(mocks.decideContentReport).toHaveBeenCalledWith('r1', { outcome: 'actioned', decision: 'Avis retiré : propos injurieux' });
    expect(mocks.listContentReports).toHaveBeenCalledTimes(2);
  });

  it('erreur de chargement : Réessayer', async () => {
    mocks.listContentReports.mockRejectedValueOnce(new ApiError(500, 'Panne'));
    mocks.listContentReports.mockResolvedValue({ reports: [], total: 0, limit: 20, offset: 0, counts: {} });
    render(<MemoryRouter><AdminCompliance /></MemoryRouter>);
    expect(await screen.findByText('Panne')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByText('Aucun signalement')).toBeInTheDocument();
  });
});

describe('Lot AL — critères de classement', () => {
  it('dit l’ordre par défaut et l’absence de placement payant', () => {
    render(<MemoryRouter><RankingCriteria /></MemoryRouter>);
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(screen.getByText(/de la plus récemment créée à la plus ancienne/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Aucun placement payant' })).toBeInTheDocument();
  });
});
