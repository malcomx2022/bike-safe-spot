import type { CommissionDTO } from '@/lib/apiTypes';
import { describeStatus, type StatusTone } from './status';

/**
 * Adaptateur : le libellé vient de `src/lib/status.ts`, source de vérité unique.
 * Ce module ne garde que la traduction vers les variantes de `<Badge>` shadcn,
 * que trois écrans admin et propriétaire consomment encore. Les écrans migrés
 * utiliseront `<StatusPill domain="commission" …>` et ce module disparaîtra.
 */

type BadgeVariant = 'default' | 'secondary' | 'destructive' | 'outline';

const VARIANT_OF_TONE: Record<StatusTone, BadgeVariant> = {
  succes: 'default',
  alerte: 'destructive',
  attente: 'outline',
  info: 'secondary',
  neutre: 'secondary',
};

export const commissionStatus = (status: string) => {
  const { label, tone } = describeStatus('commission', status);
  return { label, variant: VARIANT_OF_TONE[tone] };
};

/**
 * Une commission remboursée n'est plus une recette : `/admin/stats` et
 * `/admin/reports` l'excluent tous deux du chiffre d'affaires plateforme, et les
 * écrans qui la comptaient affichaient un troisième total pour la même métrique.
 */
export const countsAsRevenue = (c: Pick<CommissionDTO, 'status'>) => c.status !== 'refunded';

/** Somme d'un champ monétaire, arrondie au centime. */
export const sumBy = <T,>(rows: T[], pick: (row: T) => number | string) =>
  Math.round(rows.reduce((total, row) => total + Number(pick(row) ?? 0), 0) * 100) / 100;
