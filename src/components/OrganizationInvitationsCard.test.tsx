import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MyInvitationsDTO } from '@/lib/apiTypes';
import { ApiError } from '@/lib/api';
import { Toaster } from '@/components/ui/toaster';
import OrganizationInvitationsCard from './OrganizationInvitationsCard';

const listMyInvitations = vi.fn();
const acceptInvitation = vi.fn();
const declineInvitation = vi.fn();
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    api: {
      listMyInvitations: (...a: unknown[]) => listMyInvitations(...a),
      acceptInvitation: (...a: unknown[]) => acceptInvitation(...a),
      declineInvitation: (...a: unknown[]) => declineInvitation(...a),
    },
  };
});

const invitations = (over: Partial<MyInvitationsDTO> = {}): MyInvitationsDTO => ({
  email_verified: true,
  invitations: [
    {
      id: 'inv1',
      org_name: 'Vélo Parc',
      org_type: 'operator',
      role: 'staff',
      created_at: '2030-06-01T10:00:00.000Z',
      expires_at: '2030-06-15T10:00:00.000Z',
    },
  ],
  ...over,
});

const renderCard = () =>
  render(
    <>
      <OrganizationInvitationsCard />
      <Toaster />
    </>,
  );

describe('OrganizationInvitationsCard (lot B)', () => {
  beforeEach(() => {
    listMyInvitations.mockReset();
    acceptInvitation.mockReset();
    declineInvitation.mockReset();
  });

  it('ne s’affiche pas sans invitation', async () => {
    listMyInvitations.mockResolvedValue({ email_verified: true, invitations: [] });
    const { container } = renderCard();
    await waitFor(() => expect(listMyInvitations).toHaveBeenCalled());
    expect(container.querySelector('#invitations')).toBeNull();
  });

  it('accepte une invitation puis recharge la liste', async () => {
    listMyInvitations.mockResolvedValueOnce(invitations()).mockResolvedValueOnce({ email_verified: true, invitations: [] });
    acceptInvitation.mockResolvedValue({ id: 'org1', role: 'staff' });
    renderCard();
    expect(await screen.findByText('Vélo Parc')).toBeInTheDocument();
    expect(screen.getByText(/Rôle proposé : Personnel/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Accepter l’invitation de Vélo Parc' }));
    expect(acceptInvitation).toHaveBeenCalledWith('inv1');
    expect(await screen.findByText('Vous avez rejoint Vélo Parc.')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Vélo Parc')).toBeNull());
  });

  it('refuse une invitation', async () => {
    listMyInvitations.mockResolvedValueOnce(invitations()).mockResolvedValueOnce({ email_verified: true, invitations: [] });
    declineInvitation.mockResolvedValue(undefined);
    renderCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Refuser l’invitation de Vélo Parc' }));
    expect(declineInvitation).toHaveBeenCalledWith('inv1');
  });

  it('lot S : sans email vérifié, organisation masquée et aucune réponse possible', async () => {
    const masked = invitations().invitations.map((i) => ({ ...i, org_name: null }));
    listMyInvitations.mockResolvedValue({ email_verified: false, invitations: masked });
    renderCard();
    expect(await screen.findByText(/Vérifiez d’abord votre adresse email/)).toBeInTheDocument();
    expect(screen.getByText('Organisation masquée')).toBeInTheDocument();
    expect(screen.queryByText('Vélo Parc')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Accepter l’invitation de cette organisation' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Refuser l’invitation de cette organisation' })).toBeDisabled();
  });

  it('affiche l’erreur du serveur et propose de réessayer', async () => {
    listMyInvitations.mockRejectedValueOnce(new ApiError(500, 'Serveur indisponible')).mockResolvedValueOnce(invitations());
    renderCard();
    expect(await screen.findByRole('alert')).toHaveTextContent('Serveur indisponible');
    await userEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByText('Vélo Parc')).toBeInTheDocument();
  });

  it('montre le refus du serveur (invitation expirée) sans casser la carte', async () => {
    listMyInvitations.mockResolvedValue(invitations());
    acceptInvitation.mockRejectedValue(new ApiError(410, 'Cette invitation n’est plus valable'));
    renderCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Accepter l’invitation de Vélo Parc' }));
    expect(await screen.findByText('Cette invitation n’est plus valable')).toBeInTheDocument();
  });
});
