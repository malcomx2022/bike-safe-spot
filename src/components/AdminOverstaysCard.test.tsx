import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { OverstayListStatus, ReservationDTO } from '@/lib/apiTypes';
import { ApiError } from '@/lib/api';
import { Toaster } from '@/components/ui/toaster';
import AdminOverstaysCard from './AdminOverstaysCard';

const listOverstays = vi.fn();
const refundOverstay = vi.fn();
const waiveOverstay = vi.fn();
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    api: {
      listOverstays: (...a: unknown[]) => listOverstays(...a),
      refundOverstay: (...a: unknown[]) => refundOverstay(...a),
      waiveOverstay: (...a: unknown[]) => waiveOverstay(...a),
    },
  };
});

const reservation = (over: Partial<ReservationDTO> = {}): ReservationDTO =>
  ({
    id: 'r1',
    cyclist_id: 'u1',
    concierge_id: 'c1',
    start_date: '2030-06-10T08:00:00.000Z',
    end_date: '2030-06-10T10:00:00.000Z',
    status: 'completed',
    payment_status: 'paid',
    total_amount: 4,
    overstay_amount: 6,
    overstay_hours: 3,
    overstay_status: 'pending',
    overstay_due_at: '2030-06-10T12:30:00.000Z',
    overstay_reminders: 0,
    concierge_services: { name: 'Conciergerie A' },
    profiles: { full_name: 'Camille Cycliste', email: 'camille@example.com' },
    created_at: '2030-06-01T00:00:00.000Z',
    updated_at: '2030-06-10T12:30:00.000Z',
    ...over,
  }) as ReservationDTO;

const lists = (byStatus: Partial<Record<OverstayListStatus, ReservationDTO[]>>) =>
  listOverstays.mockImplementation(async (status: OverstayListStatus) => {
    const overstays = byStatus[status] ?? [];
    return { count: overstays.length, amount: overstays.reduce((s, r) => s + (r.overstay_amount ?? 0), 0), overstays };
  });

const setup = () =>
  render(
    <>
      <AdminOverstaysCard />
      <Toaster />
    </>,
  );

beforeEach(() => {
  listOverstays.mockReset();
  refundOverstay.mockReset();
  waiveOverstay.mockReset();
});

describe('AdminOverstaysCard', () => {
  it('liste les impayés avec leurs relances et le total dû', async () => {
    lists({
      pending: [
        reservation(),
        reservation({ id: 'r2', overstay_amount: 4, overstay_reminders: 2, profiles: { full_name: 'Dom' } as ReservationDTO['profiles'] }),
      ],
    });
    setup();
    expect(await screen.findByText('Impayés (2)')).toBeInTheDocument();
    expect(screen.getByText(/Total dû : 10,00/)).toBeInTheDocument();
    expect(screen.getByText('Aucune relance')).toBeInTheDocument();
    expect(screen.getByText('Mise en demeure envoyée')).toBeInTheDocument();
  });

  it('abandonne un impayé avec un motif', async () => {
    lists({ pending: [reservation()] });
    waiveOverstay.mockResolvedValue(reservation({ overstay_status: 'waived' }));
    setup();
    await userEvent.click(await screen.findByRole('button', { name: 'Abandonner' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Motif'), 'Erreur de pointage');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Confirmer' }));
    await waitFor(() => expect(waiveOverstay).toHaveBeenCalledWith('r1', 'Erreur de pointage'));
  });

  it('rembourse un dépassement encaissé, en partie, et affiche le refus du serveur', async () => {
    lists({ paid: [reservation({ overstay_status: 'paid', overstay_paid_at: '2030-06-11T09:00:00.000Z' })] });
    refundOverstay.mockResolvedValueOnce({ ...reservation({ overstay_status: 'partially_refunded' }), refund_amount: 2 });
    setup();
    await userEvent.click(await screen.findByRole('tab', { name: 'Encaissés (1)' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Rembourser' }));
    let dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Montant (€)'), '2,5');
    await userEvent.type(within(dialog).getByLabelText('Motif'), 'Geste commercial');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Confirmer' }));
    await waitFor(() => expect(refundOverstay).toHaveBeenCalledWith('r1', { amount: 2.5, reason: 'Geste commercial' }));
    expect(await screen.findByText('Dépassement remboursé')).toBeInTheDocument();

    refundOverstay.mockRejectedValueOnce(new ApiError(400, 'Montant supérieur à ce qui reste acquis'));
    await userEvent.click(await screen.findByRole('tab', { name: 'Encaissés (1)' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Rembourser' }));
    dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Motif'), 'Tout');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Confirmer' }));
    expect(await screen.findByText('Montant supérieur à ce qui reste acquis')).toBeInTheDocument();
    expect(refundOverstay).toHaveBeenLastCalledWith('r1', { amount: undefined, reason: 'Tout' });
  });

  it('exige un motif avant d’appeler le serveur', async () => {
    lists({ pending: [reservation()] });
    setup();
    await userEvent.click(await screen.findByRole('button', { name: 'Abandonner' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Confirmer' }));
    expect(await screen.findByText('Motif requis')).toBeInTheDocument();
    expect(waiveOverstay).not.toHaveBeenCalled();
  });
});

describe('AdminOverstaysCard — Lot O', () => {
  it('compte les dépassements en base, pas sur la liste plafonnée', async () => {
    listOverstays.mockImplementation(async (status: OverstayListStatus) =>
      status === 'pending'
        ? { count: 250, amount: 1500, overstays: [reservation()] }
        : status === 'paid'
          ? { count: 120, amount: 0, overstays: [reservation({ id: 'r9', overstay_status: 'paid' })] }
          : { count: 3, amount: 0, overstays: [] },
    );
    setup();
    expect(await screen.findByText('Impayés (250)')).toBeInTheDocument();
    expect(screen.getByText('Encaissés (123)')).toBeInTheDocument();
    expect(screen.getByText(/1 affichés sur 250/)).toBeInTheDocument();
  });

  it('propose de réessayer après un échec de chargement', async () => {
    lists({});
    // Le premier appel du premier chargement échoue : tout le chargement échoue.
    listOverstays.mockRejectedValueOnce(new ApiError(500, 'Serveur indisponible'));
    setup();
    expect(await screen.findByText('Serveur indisponible')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByText('Impayés (0)')).toBeInTheDocument();
  });
});
