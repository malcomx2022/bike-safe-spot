import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SanctionSiteDTO } from '@/lib/apiTypes';
import { ApiError } from '@/lib/api';
import AdminSanctionsCard from './AdminSanctionsCard';
import { availableActions } from '@/lib/sanctions';

const listSanctions = vi.fn();
const openSanctionNotice = vi.fn();
const suspendConcierge = vi.fn();
const unsuspendConcierge = vi.fn();
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    api: {
      listSanctions: () => listSanctions(),
      openSanctionNotice: (...a: unknown[]) => openSanctionNotice(...a),
      suspendConcierge: (...a: unknown[]) => suspendConcierge(...a),
      unsuspendConcierge: (...a: unknown[]) => unsuspendConcierge(...a),
    },
  };
});

const DAY = 86_400_000;
const site = (over: Partial<SanctionSiteDTO> = {}) =>
  ({
    id: 's1',
    name: 'Abri du Marché',
    cancellations: 3,
    owner_accepted_terms: true,
    suspensions_12_months: 0,
    sanction_notice_at: null,
    suspended_until: null,
    ...over,
  }) as SanctionSiteDTO;

describe('availableActions (§ 7.3)', () => {
  const now = new Date('2030-06-01T12:00:00Z');
  it("n'ouvre la procédure qu'à partir de 3 annulations et CGU acceptées", () => {
    expect(availableActions(site({ cancellations: 2 }), now)).toEqual([]);
    expect(availableActions(site(), now)).toEqual(['notice']);
    expect(availableActions(site({ owner_accepted_terms: false }), now)).toEqual([]);
  });
  it('ne suspend qu’après le délai d’observations', () => {
    const opened = (days: number) => site({ sanction_notice_at: new Date(now.getTime() - days * DAY).toISOString() });
    expect(availableActions(opened(3), now)).toEqual(['unsuspend']);
    expect(availableActions(opened(8), now)).toEqual(['suspend', 'unsuspend']);
  });
  it('un site suspendu ne peut qu’être rétabli', () => {
    expect(availableActions(site({ suspended_until: new Date(now.getTime() + DAY).toISOString() }), now)).toEqual(['unsuspend']);
  });
});

describe('AdminSanctionsCard', () => {
  beforeEach(() => {
    listSanctions.mockReset().mockResolvedValue({ window_days: 90, sites: [site()] });
    openSanctionNotice.mockReset().mockResolvedValue({});
  });

  it('ouvre la procédure avec un motif écrit', async () => {
    render(<AdminSanctionsCard />);
    await userEvent.click(await screen.findByRole('button', { name: 'Ouvrir la procédure' }));
    const confirm = screen.getByRole('button', { name: 'Confirmer' });
    expect(confirm).toBeDisabled();
    await userEvent.type(screen.getByRole('textbox'), 'Trois annulations en 90 jours');
    await userEvent.click(confirm);
    await waitFor(() => expect(openSanctionNotice).toHaveBeenCalledWith('s1', 'Trois annulations en 90 jours'));
  });

  it('ne confond pas un échec de chargement avec « aucun site à suivre » (Lot H)', async () => {
    listSanctions.mockReset().mockRejectedValueOnce(new ApiError(503, 'Service indisponible'));
    listSanctions.mockResolvedValue({ window_days: 90, sites: [site()] });
    render(<AdminSanctionsCard />);
    expect(await screen.findByText('Service indisponible')).toBeInTheDocument();
    expect(screen.queryByText('Aucun site à suivre.')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Réessayer/ }));
    expect(await screen.findByText('Abri du Marché')).toBeInTheDocument();
  });
});
