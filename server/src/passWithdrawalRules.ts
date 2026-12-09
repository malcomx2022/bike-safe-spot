/**
 * Lot AM (D4) : règles pures de la rétractation d'un pass, sans dépendance (le sérialiseur les
 * lit). Copiées côté front dans `src/lib/passWithdrawal.ts` (`lotAMSync.test.ts`).
 */

export const WITHDRAWAL_DAYS = 14;
export const DAY_MS = 86_400_000;
export const OPEN_PASS_STATUSES = ['pending', 'active', 'past_due'];
const round2 = (n: number) => Math.round(n * 100) / 100;

export type WithdrawalKind = 'withdrawal' | 'termination';

export function withdrawalEndsAt(createdAt: Date): Date {
  return new Date(createdAt.getTime() + WITHDRAWAL_DAYS * DAY_MS);
}

/**
 * Part d'une période due à la date `at` : jours entamés depuis le début de la période sur sa
 * durée, appliqués au prix payé, jamais plus que ce qui reste acquis. Copiée dans
 * `src/lib/passWithdrawal.ts` (comparée par `lotAMSync.test.ts`).
 */
export function withdrawalSplit(p: {
  total: number;
  acquired: number;
  periodStart: Date;
  periodEnd: Date;
  at: Date;
  owesElapsed: boolean;
}): { owed: number; refund: number } {
  const elapsedMs = p.at.getTime() - p.periodStart.getTime();
  const totalDays = Math.max(1, Math.round((p.periodEnd.getTime() - p.periodStart.getTime()) / DAY_MS));
  const days = elapsedMs <= 0 ? 0 : Math.min(totalDays, Math.ceil(elapsedMs / DAY_MS));
  const owed = p.owesElapsed ? round2(Math.min(p.acquired, (p.total * days) / totalDays)) : 0;
  return { owed, refund: round2(Math.max(0, p.acquired - owed)) };
}

type PassForWithdrawal = {
  status: string;
  createdAt: Date;
  withdrawnAt: Date | null;
  withdrawalKind: string | null;
  freeTerminationSince: Date | null;
};

/** Ce que le cycliste peut faire maintenant (null : rien), une demande commencée comprise. */
export function withdrawalMode(pass: PassForWithdrawal, now: Date = new Date()): WithdrawalKind | null {
  if (pass.withdrawnAt) return pass.withdrawalKind as WithdrawalKind;
  if (!OPEN_PASS_STATUSES.includes(pass.status)) return null;
  if (now.getTime() <= withdrawalEndsAt(pass.createdAt).getTime()) return 'withdrawal';
  if (pass.freeTerminationSince && pass.status !== 'pending') return 'termination';
  return null;
}
