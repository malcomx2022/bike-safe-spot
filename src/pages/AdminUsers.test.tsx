import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { AdminUserDTO } from '@/lib/apiTypes';
import { ApiError } from '@/lib/api';
import AdminUsers from './AdminUsers';

const adminUsers = vi.fn();
const setUserActive = vi.fn();
const setUserRole = vi.fn();

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'me', email: 'admin@example.com', role: 'admin' },
    userRole: 'admin',
    loading: false,
    signOut: vi.fn(),
  }),
}));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    api: {
      adminUsers: (...a: unknown[]) => adminUsers(...a),
      setUserActive: (...a: unknown[]) => setUserActive(...a),
      setUserRole: (...a: unknown[]) => setUserRole(...a),
    },
  };
});

const account = (over: Partial<AdminUserDTO> = {}): AdminUserDTO =>
  ({
    id: 'u1',
    email: 'jean@example.com',
    full_name: 'Jean Cycliste',
    phone: null,
    role: 'cyclist',
    is_active: true,
    deleted_at: null,
    email_verified: true,
    mfa_enabled: false,
    created_at: '2031-01-02T09:00:00.000Z',
    updated_at: '2031-01-02T09:00:00.000Z',
    ...over,
  }) as AdminUserDTO;

const me = account({ id: 'me', email: 'admin@example.com', full_name: 'Moi', role: 'admin' });

const renderPage = () =>
  render(
    <MemoryRouter>
      <AdminUsers />
    </MemoryRouter>,
  );

/**
 * La carte d'un compte, à partir d'un texte qu'elle contient. La navigation
 * affiche aussi l'email de l'administrateur connecté : on retient donc la
 * correspondance qui vit réellement dans une carte de la liste.
 */
const cardOf = async (text: string | RegExp) => {
  let card: Element | null | undefined;
  // `findAllByText` s'arrête à la première correspondance : elle tomberait sur
  // la navigation avant même que la liste soit chargée. On attend donc une
  // correspondance qui vit réellement dans une carte.
  await waitFor(() => {
    card = screen.queryAllByText(text).map((el) => el.closest('.rounded-lg')).find(Boolean);
    expect(card).toBeTruthy();
  });
  return card as HTMLElement;
};

/** Forme paginée de `GET /admin/users` (lot C) ; `active` = comptes non effacés. */
const usersPage = (users: AdminUserDTO[], over: { total?: number; active?: number } = {}) => ({
  users,
  total: over.total ?? users.length,
  limit: 25,
  offset: 0,
  active: over.active ?? users.filter((u) => !u.deleted_at).length,
});

describe('AdminUsers', () => {
  beforeEach(() => {
    setUserActive.mockClear();
    setUserRole.mockClear();
    setUserActive.mockResolvedValue({ id: 'u1', is_active: false });
    setUserRole.mockResolvedValue({ id: 'u1', role: 'owner' });
  });

  it("empêche l'administrateur d'agir sur son propre compte", async () => {
    adminUsers.mockResolvedValue(usersPage([me, account()]));
    renderPage();

    const mine = await cardOf('admin@example.com');
    expect(within(mine).getByRole('button', { name: /suspendre/i })).toBeDisabled();
    expect(within(mine).getByRole('combobox', { name: /rôle de admin@example.com/i })).toBeDisabled();

    // La ligne d'un autre compte reste pilotable.
    const other = await cardOf('jean@example.com');
    expect(within(other).getByRole('button', { name: /suspendre/i })).toBeEnabled();
  });

  it('transmet le motif de suspension au serveur', async () => {
    adminUsers.mockResolvedValue(usersPage([account()]));
    renderPage();

    const card = await cardOf('jean@example.com');
    await userEvent.click(within(card).getByRole('button', { name: /suspendre/i }));

    await userEvent.type(
      await screen.findByLabelText(/motif/i),
      'abus signalé',
    );
    await userEvent.click(screen.getByRole('button', { name: /confirmer la suspension/i }));

    expect(setUserActive).toHaveBeenCalledWith('u1', false, 'abus signalé');
  });

  it('demande confirmation avant un changement de rôle et prévient pour une promotion admin', async () => {
    adminUsers.mockResolvedValue(usersPage([account()]));
    renderPage();

    const card = await cardOf('jean@example.com');
    await userEvent.click(within(card).getByRole('combobox', { name: /rôle de jean@example.com/i }));
    await userEvent.click(await screen.findByRole('option', { name: 'Administrateur' }));

    // Rien n'est envoyé tant que la confirmation n'est pas donnée.
    expect(setUserRole).not.toHaveBeenCalled();
    expect(
      await screen.findByText(/accède à l'ensemble des comptes, des paiements/i),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /^confirmer$/i }));
    expect(setUserRole).toHaveBeenCalledWith('u1', 'admin');
  });

  it('verrouille un compte effacé au titre du RGPD', async () => {
    adminUsers.mockResolvedValue(
      usersPage([
        account({ is_active: false, deleted_at: '2031-02-01T00:00:00.000Z', full_name: 'Compte supprimé' }),
      ]),
    );
    renderPage();

    // `anonymizeUser` renomme le compte « Compte supprimé » : c'est la date
    // d'effacement, pas le nom, qui identifie la ligne de façon fiable.
    const card = await cardOf('jean@example.com');
    expect(within(card).getByText(/supprimé le/i)).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: /réactiver/i })).toBeDisabled();
    expect(within(card).getByRole('combobox', { name: /rôle de/i })).toBeDisabled();

    // Un compte effacé n'est plus un utilisateur de la plateforme.
    expect(screen.getByRole('heading', { name: 'Utilisateurs (0)' })).toBeInTheDocument();
  });

  it('distingue un échec de chargement d’une liste vide', async () => {
    adminUsers.mockRejectedValue(new ApiError(503, 'Service indisponible'));
    renderPage();

    expect(await screen.findByText('Service indisponible')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /réessayer/i })).toBeInTheDocument();
    expect(screen.queryByText(/aucun utilisateur ne correspond/i)).not.toBeInTheDocument();
  });

  it('cherche et filtre côté serveur, après une pause de frappe (lot C)', async () => {
    adminUsers.mockResolvedValue(usersPage([account()]));
    renderPage();
    await cardOf('jean@example.com');
    expect(adminUsers).toHaveBeenLastCalledWith({ q: undefined, role: undefined, limit: 25, offset: 0 });

    await userEvent.type(screen.getByLabelText('Rechercher un utilisateur'), 'jean');
    await waitFor(() =>
      expect(adminUsers).toHaveBeenLastCalledWith({ q: 'jean', role: undefined, limit: 25, offset: 0 }),
    );
    // Une requête par pause, pas une par touche.
    expect(adminUsers.mock.calls.filter(([p]) => p.q && p.q !== 'jean')).toHaveLength(0);
  });

  it('pagine la liste et garde le compteur de la plateforme (lot C)', async () => {
    adminUsers.mockResolvedValue(usersPage([account()], { total: 60, active: 57 }));
    renderPage();
    await cardOf('jean@example.com');
    expect(screen.getByRole('heading', { name: 'Utilisateurs (57)' })).toBeInTheDocument();
    expect(screen.getByText('Page 1 sur 3')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Page suivante' }));
    await waitFor(() =>
      expect(adminUsers).toHaveBeenLastCalledWith({ q: undefined, role: undefined, limit: 25, offset: 25 }),
    );
  });
});
