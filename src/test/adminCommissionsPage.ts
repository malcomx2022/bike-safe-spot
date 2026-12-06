import type { AdminCommissionsDTO, CommissionDTO } from '@/lib/apiTypes';

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Lot C — reproduit `GET /commissions/admin` sur une liste en mémoire, pour les tests des
 * pages admin : filtre de statut et page sur la liste, totaux et effectifs sur tout le jeu
 * (les remboursées hors recette, comme le serveur).
 */
export function adminCommissionsPage(
  rows: CommissionDTO[],
  params: { status?: string; limit?: number; offset?: number } = {},
): AdminCommissionsDTO {
  const limit = params.limit ?? 20;
  const offset = params.offset ?? 0;
  const filtered = params.status ? rows.filter((c) => c.status === params.status) : rows;
  const sum = (status: string | null, pick: (c: CommissionDTO) => number) =>
    round2(
      rows
        .filter((c) => (status === null ? c.status !== 'refunded' : c.status === status))
        .reduce((s, c) => s + Number(pick(c)), 0),
    );
  const count = (status: string) => rows.filter((c) => c.status === status).length;
  return {
    commissions: filtered.slice(offset, offset + limit),
    total: filtered.length,
    limit,
    offset,
    totals: {
      earned: sum(null, (c) => c.owner_payout_amount),
      pending: sum('pending', (c) => c.owner_payout_amount),
      paid: sum('paid', (c) => c.owner_payout_amount),
      refunded: sum('refunded', (c) => c.owner_payout_amount),
      platform_revenue: sum(null, (c) => c.platform_amount),
    },
    counts: { all: rows.length, pending: count('pending'), paid: count('paid'), refunded: count('refunded') },
  };
}
