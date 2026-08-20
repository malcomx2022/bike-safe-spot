import type { CommissionDTO } from '@/lib/apiTypes';

/**
 * Libellés des statuts de commission. `refunded` manquait aux tables locales des
 * pages admin, qui retombaient sur « En attente » : de l'argent remboursé était
 * présenté comme dû.
 */
export const COMMISSION_STATUS: Record<
  string,
  { label: string; variant: 'default' | 'secondary' | 'destructive' | 'outline' }
> = {
  pending: { label: 'En attente', variant: 'outline' },
  paid: { label: 'Payée', variant: 'default' },
  refunded: { label: 'Remboursée', variant: 'destructive' },
  cancelled: { label: 'Annulée', variant: 'secondary' },
};

/** Repli si le serveur introduit un statut que la page ne connaît pas encore. */
export const commissionStatus = (status: string) =>
  COMMISSION_STATUS[status] ?? { label: status, variant: 'secondary' as const };

/**
 * Une commission remboursée n'est plus une recette : `/admin/stats` et
 * `/admin/reports` l'excluent tous deux du chiffre d'affaires plateforme, et les
 * écrans qui la comptaient affichaient un troisième total pour la même métrique.
 */
export const countsAsRevenue = (c: Pick<CommissionDTO, 'status'>) => c.status !== 'refunded';

/** Somme d'un champ monétaire, arrondie au centime. */
export const sumBy = <T,>(rows: T[], pick: (row: T) => number | string) =>
  Math.round(rows.reduce((total, row) => total + Number(pick(row) ?? 0), 0) * 100) / 100;
