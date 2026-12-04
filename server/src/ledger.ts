import { prisma } from './prisma.js';

// Accounting accounts for the append-only ledger (grand-livre).
export const LEDGER_ACCOUNTS = [
  'gmv', // volume transigé (encaissé des cyclistes)
  'platform_commission', // commission plateforme réalisée
  'owner_payable', // dû aux propriétaires (non encore versé)
  'owner_paid', // effectivement versé aux propriétaires
  'refund', // remboursé aux cyclistes
  'cancellation_fee', // frais d'annulation retenus
  'host_penalty', // pénalités d'annulation des hôtes, compensées sur leurs versements
  'host_payment', // encaissé directement des hôtes (pénalité facturée, DECISIONS_JURIDIQUES § 7.2)
] as const;

export type LedgerAccount = (typeof LEDGER_ACCOUNTS)[number];

const round2 = (n: number) => Math.round(n * 100) / 100;

interface LedgerBase {
  entryType: 'payment' | 'payout' | 'refund' | 'cancellation';
  occurredAt: Date;
  reference: string;
  description: string;
  ownerId?: string | null;
  reservationId?: string | null;
  payoutId?: string | null;
}

interface AccountMovement {
  account: LedgerAccount;
  amount: number; // signed
}

// A Prisma transaction client (or the base client) — kept loose to avoid churn.
type Db = { ledgerEntry: { createMany: (args: any) => Promise<unknown>; findMany: (args?: any) => Promise<any[]> } };

/** Append one row per non-zero movement for a single financial event. */
export async function recordLedger(db: Db, base: LedgerBase, movements: AccountMovement[]): Promise<void> {
  const rows = movements
    .filter((m) => round2(m.amount) !== 0)
    .map((m) => ({
      occurredAt: base.occurredAt,
      entryType: base.entryType,
      account: m.account,
      amount: round2(m.amount),
      ownerId: base.ownerId ?? null,
      reservationId: base.reservationId ?? null,
      payoutId: base.payoutId ?? null,
      reference: base.reference,
      description: base.description,
    }));
  if (rows.length > 0) await db.ledgerEntry.createMany({ data: rows });
}

/**
 * Reverse the owner's share of a reservation when it is refunded: from the
 * `owner_payable` account if the commission is still due, or from `owner_paid`
 * if it was already disbursed (clawback). Keeps the ledger balanced.
 */
export function ownerReversalAccount(commissionStatus: string | undefined): LedgerAccount {
  return commissionStatus === 'paid' ? 'owner_paid' : 'owner_payable';
}

/**
 * Soldes par compte sur un filtre arbitraire (type, compte, dates).
 *
 * Agrégé en base : la version précédente chargeait toutes les écritures du
 * journal — 5 278 lignes sur la base de test — pour les additionner en mémoire.
 */
export async function accountBalances(
  where: Record<string, unknown> = {},
): Promise<Record<LedgerAccount, number>> {
  const rows = await prisma.ledgerEntry.groupBy({
    by: ['account'],
    where,
    _sum: { amount: true },
  });
  const balances = Object.fromEntries(LEDGER_ACCOUNTS.map((a) => [a, 0])) as Record<LedgerAccount, number>;
  for (const row of rows) {
    if (row.account in balances) balances[row.account as LedgerAccount] = round2(Number(row._sum.amount ?? 0));
  }
  return balances;
}

/**
 * Contrôle de réconciliation, sur une période optionnelle.
 *
 * Volontairement insensible aux filtres par type et par compte : un
 * sous-ensemble ainsi filtré ne s'équilibre pas par construction, et afficher
 * « déséquilibré » dès qu'un filtre est actif serait une fausse alerte sur un
 * écran comptable.
 */
export async function summarizeLedger(range?: { from?: Date; to?: Date }): Promise<{
  balances: Record<LedgerAccount, number>;
  reconciled: boolean;
  net_in: number;
  accounted: number;
}> {
  const where: Record<string, unknown> = {};
  if (range?.from || range?.to) {
    where.occurredAt = { ...(range.from ? { gte: range.from } : {}), ...(range.to ? { lte: range.to } : {}) };
  }
  const balances = await accountBalances(where);

  // Money in (gmv + paiements directs des hôtes − refund) must equal what is accounted
  // across the other buckets.
  const netIn = round2(balances.gmv + balances.host_payment - balances.refund);
  const accounted = round2(
    balances.platform_commission +
      balances.owner_payable +
      balances.owner_paid +
      balances.cancellation_fee +
      balances.host_penalty,
  );
  return { balances, reconciled: netIn === accounted, net_in: netIn, accounted };
}
