import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { HostPenaltyDTO } from '@/lib/apiTypes';
import { ApiError } from '@/lib/api';
import { Toaster } from '@/components/ui/toaster';
import HostPenaltiesCard from './HostPenaltiesCard';

const listPenalties = vi.fn();
const waivePenalty = vi.fn();
const createPenaltyIntent = vi.fn();
const confirmPenaltyPayment = vi.fn();
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    api: {
      listPenalties: (...a: unknown[]) => listPenalties(...a),
      waivePenalty: (...a: unknown[]) => waivePenalty(...a),
      createPenaltyIntent: (...a: unknown[]) => createPenaltyIntent(...a),
      confirmPenaltyPayment: (...a: unknown[]) => confirmPenaltyPayment(...a),
    },
  };
});

const penalty = (over: Partial<HostPenaltyDTO> = {}): HostPenaltyDTO => ({
  id: 'p1',
  owner_id: 'o1',
  reservation_id: 'r1',
  amount: 10,
  status: 'pending',
  payout_id: null,
  settled_at: null,
  waived_at: null,
  waive_reason: null,
  created_at: '2030-06-14T10:00:00.000Z',
  reservation_start: '2030-06-20T09:00:00.000Z',
  concierge_name: 'Conciergerie A',
  owner_profile: { id: 'o1', email: 'hote@example.com', full_name: 'Hélène Hôte', phone: null } as HostPenaltyDTO['owner_profile'],
  ...over,
});

/** Réponse paginée (Lot H) : le reste dû est celui que le serveur calcule sur tout le périmètre. */
const pageOf = (penalties: HostPenaltyDTO[], due?: number) => ({
  penalties,
  total: penalties.length,
  limit: 20,
  offset: 0,
  due_total:
    due ?? penalties.reduce((sum, p) => sum + (p.status === 'pending' ? (p.remaining_amount ?? p.amount) : 0), 0),
});

const setup = (scope: 'owner' | 'admin') =>
  render(
    <>
      <HostPenaltiesCard scope={scope} />
      <Toaster />
    </>,
  );

describe('HostPenaltiesCard', () => {
  beforeEach(() => {
    listPenalties.mockReset();
    waivePenalty.mockReset();
  });

  it("reste absente pour un hôte sans pénalité", async () => {
    listPenalties.mockResolvedValue(pageOf([]));
    const { container } = setup('owner');
    await waitFor(() => expect(listPenalties).toHaveBeenCalledWith('owner', { limit: 20, offset: 0 }));
    expect(container.querySelector('h3')).toBeNull();
    expect(screen.queryByText("Pénalités d'annulation")).not.toBeInTheDocument();
  });

  it("montre à l'hôte ce qu'il doit et où en est chaque pénalité, sans bouton de remise", async () => {
    listPenalties.mockResolvedValue(pageOf([
      penalty(),
      penalty({ id: 'p2', amount: 15, status: 'settled', payout_reference: 'PO-ABC', settled_at: '2030-07-01T10:00:00.000Z' }),
      penalty({ id: 'p3', status: 'waived', waive_reason: 'Inondation', waived_at: '2030-07-02T10:00:00.000Z' }),
    ]));
    setup('owner');

    expect(await screen.findByText(/Reste dû : 10,00\s€/)).toBeInTheDocument();
    expect(screen.getByText(/prochains versements, en plusieurs fois si besoin/)).toBeInTheDocument();
    expect(screen.getByText(/Déduite du versement PO-ABC/)).toBeInTheDocument();
    expect(screen.getByText(/Remise le .* — Inondation/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remettre' })).not.toBeInTheDocument();
  });

  it('montre une pénalité recouvrée en partie : déjà déduit, reste, part du prochain lot', async () => {
    listPenalties.mockResolvedValue(pageOf([
      penalty({
        amount: 50,
        recovered_amount: 20,
        remaining_amount: 30,
        offset_amount: 12,
        payout_id: 'po2',
        payout_reference: 'PO-NEXT',
        offsets: [{ amount: 20, payout_reference: 'PO-1', created_at: '2030-06-30T10:00:00.000Z' }],
      }),
      penalty({
        id: 'p2',
        amount: 40,
        status: 'settled',
        payout_reference: 'PO-3',
        settled_at: '2030-07-15T10:00:00.000Z',
        offsets: [
          { amount: 25, payout_reference: 'PO-2', created_at: '2030-07-01T10:00:00.000Z' },
          { amount: 15, payout_reference: 'PO-3', created_at: '2030-07-15T10:00:00.000Z' },
        ],
      }),
    ]));
    setup('owner');

    // Le reste dû compte ce qui reste à recouvrer, pas le montant initial.
    expect(await screen.findByText(/Reste dû : 30,00\s€/)).toBeInTheDocument();
    expect(screen.getByText(/20,00\s€ déjà déduits, reste 30,00\s€\. 12,00\s€ seront déduits du versement PO-NEXT/)).toBeInTheDocument();
    expect(screen.getByText(/Déduite en 2 fois, soldée le .* \(versement PO-3\)/)).toBeInTheDocument();
  });

  it("laisse l'admin remettre une pénalité due, avec un motif", async () => {
    listPenalties.mockResolvedValue(pageOf([penalty()]));
    waivePenalty.mockResolvedValue(penalty({ status: 'waived' }));
    const user = userEvent.setup();
    setup('admin');

    expect(await screen.findByText('Hélène Hôte')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remettre' }));
    const confirm = screen.getByRole('button', { name: 'Confirmer la remise' });
    expect(confirm).toBeDisabled();
    await user.type(screen.getByLabelText('Motif de la remise'), 'Force majeure');
    await user.click(confirm);

    expect(waivePenalty).toHaveBeenCalledWith('p1', 'Force majeure');
    expect(await screen.findByText('Pénalité remise')).toBeInTheDocument();
    await waitFor(() => expect(listPenalties).toHaveBeenCalledTimes(2));
  });

  it("affiche le refus du serveur et garde le formulaire", async () => {
    listPenalties.mockResolvedValue(pageOf([penalty()]));
    waivePenalty.mockRejectedValue(new ApiError(409, 'Le versement qui compense cette pénalité est en cours'));
    const user = userEvent.setup();
    setup('admin');

    await user.click(await screen.findByRole('button', { name: 'Remettre' }));
    await user.type(screen.getByLabelText('Motif de la remise'), 'Erreur');
    await user.click(screen.getByRole('button', { name: 'Confirmer la remise' }));

    expect(await screen.findByText('Le versement qui compense cette pénalité est en cours')).toBeInTheDocument();
    expect(screen.getByLabelText('Motif de la remise')).toBeInTheDocument();
  });

  it("ne confond pas un chargement en échec avec « aucune pénalité »", async () => {
    listPenalties.mockRejectedValue(new Error('boom'));
    setup('admin');
    expect(await screen.findByText('Impossible de charger les pénalités.')).toBeInTheDocument();
    expect(within(document.body).queryByText('Aucune pénalité.')).not.toBeInTheDocument();
  });

  it('facturée puis mise en demeure : le dit à l’hôte, qui règle en ligne', async () => {
    listPenalties.mockResolvedValue(pageOf([
      penalty({ invoiced_at: '2030-08-14T10:00:00.000Z', due_at: '2030-09-13T10:00:00.000Z', formal_notice_at: '2030-09-13T10:00:00.000Z' }),
    ]));
    createPenaltyIntent.mockResolvedValue({ mock: true, amount: 10 });
    confirmPenaltyPayment.mockResolvedValue(penalty({ status: 'settled', paid_at: '2030-09-20T10:00:00.000Z', paid_amount: 10 }));
    setup('owner');
    expect(await screen.findByText(/Mise en demeure le/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Régler en ligne' }));
    await waitFor(() => expect(confirmPenaltyPayment).toHaveBeenCalledWith('p1'));
    expect(createPenaltyIntent).toHaveBeenCalledWith('p1');
  });

  it('Lot AI (F2) : « Pénalité réglée » seulement si le serveur l’a soldée', async () => {
    listPenalties.mockResolvedValue(pageOf([penalty()]));
    createPenaltyIntent.mockResolvedValue({ mock: true, amount: 10 });
    confirmPenaltyPayment.mockResolvedValue(penalty({ status: 'settled', paid_amount: 10 }));
    setup('owner');
    await userEvent.click(await screen.findByRole('button', { name: 'Régler en ligne' }));
    expect(await screen.findByText('Pénalité réglée')).toBeInTheDocument();
  });

  it('Lot AI (F2) : un refus du serveur (409) ne dit pas « réglée »', async () => {
    listPenalties.mockResolvedValue(pageOf([penalty()]));
    createPenaltyIntent.mockResolvedValue({ mock: true, amount: 10 });
    confirmPenaltyPayment.mockRejectedValue(new ApiError(409, 'Cette pénalité a été remise : le paiement est rendu.'));
    setup('owner');
    await userEvent.click(await screen.findByRole('button', { name: 'Régler en ligne' }));
    expect(await screen.findByText('Pénalité non réglée')).toBeInTheDocument();
    expect(screen.getByText(/le paiement est rendu/)).toBeInTheDocument();
    expect(screen.queryByText('Pénalité réglée')).toBeNull();
  });

  it('Lot AI (F2) : un paiement pas encore confirmé (402) est « en cours de vérification »', async () => {
    listPenalties.mockResolvedValue(pageOf([penalty()]));
    createPenaltyIntent.mockResolvedValue({ mock: true, amount: 10 });
    confirmPenaltyPayment.mockRejectedValue(new ApiError(402, "Le paiement n'est pas confirmé"));
    setup('owner');
    await userEvent.click(await screen.findByRole('button', { name: 'Régler en ligne' }));
    expect(await screen.findByText('Paiement en cours de vérification')).toBeInTheDocument();
    expect(screen.queryByText('Pénalité réglée')).toBeNull();
  });

  it("signale à l'admin une injonction de payer possible", async () => {
    listPenalties.mockResolvedValue(pageOf([penalty({ amount: 200, injunction_eligible: true, formal_notice_at: '2030-09-13T10:00:00.000Z' })]));
    setup('admin');
    expect(await screen.findByText('Injonction possible')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Régler en ligne' })).not.toBeInTheDocument();
  });

  it('affiche le reste dû du serveur (toutes pages) et pagine la liste', async () => {
    const first = Array.from({ length: 20 }, (_, n) => penalty({ id: `p${n}`, concierge_name: `Site ${n}` }));
    listPenalties.mockImplementation((_scope: string, { offset }: { offset: number }) =>
      Promise.resolve({
        ...pageOf(offset === 0 ? first : [penalty({ id: 'p20', concierge_name: 'Site 20' })]),
        total: 21,
        // 21 pénalités de 10 € : le total n'est pas la somme de la page affichée (200 €).
        due_total: 210,
      }),
    );
    const user = userEvent.setup();
    setup('admin');

    expect(await screen.findByText(/Reste dû : 210,00\s€/)).toBeInTheDocument();
    expect(screen.getByText('Page 1 sur 2')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Page suivante' }));
    expect(await screen.findByText(/Site 20/)).toBeInTheDocument();
    expect(listPenalties).toHaveBeenLastCalledWith('admin', { limit: 20, offset: 20 });
    expect(screen.getByText(/Reste dû : 210,00\s€/)).toBeInTheDocument();
  });
});
