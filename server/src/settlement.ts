import type { Prisma } from '@prisma/client';
import { env } from './env.js';
import { recordLedger } from './ledger.js';
import { inForceCommission } from './hostTerms.js';

export interface CommissionTerms {
  rate: number;
  fixedFee: number;
}

/**
 * Taux de commission en vigueur (version de `commission_settings` dont la prise d'effet est
 * passée — Lot AL : une hausse programmée ne s'applique qu'à sa date, après le préavis).
 */
export async function commissionTerms(): Promise<CommissionTerms> {
  const settings = await inForceCommission();
  return {
    rate: settings ? Number(settings.commissionRate) : env.defaultCommissionRate,
    fixedFee: settings ? Number(settings.fixedFee) : 0,
  };
}

/**
 * Une commission porte la vente d'une réservation (`reservation`) ou celle de son
 * dépassement (`overstayReservation`) — jamais les deux. Ces trois aides évitent à chaque
 * lecteur (listes, exports, bordereaux, statistiques) de refaire la distinction.
 */
export const saleInclude = {
  reservation: { include: { concierge: true } },
  overstayReservation: { include: { concierge: true } },
} satisfies Prisma.CommissionInclude;

/** Commissions des ventes faites sur ces sites, dépassements compris. */
export function salesOfSites(conciergeId: string | { in: string[] }): Prisma.CommissionWhereInput {
  return { OR: [{ reservation: { conciergeId } }, { overstayReservation: { conciergeId } }] };
}

/** La réservation d'une commission, le montant encaissé de cette vente et sa nature. */
export function saleOf<R extends { totalAmount: unknown; overstayAmount: unknown }>(c: {
  reservation?: R | null;
  overstayReservation?: R | null;
}): { reservation: R | null; gross: number; overstay: boolean } {
  if (c.overstayReservation) {
    return { reservation: c.overstayReservation, gross: Number(c.overstayReservation.overstayAmount ?? 0), overstay: true };
  }
  return { reservation: c.reservation ?? null, gross: Number(c.reservation?.totalAmount ?? 0), overstay: false };
}

/**
 * Seule écriture d'une vente encaissée — réservation ponctuelle (`settleReservation`),
 * période de pass (`passes.ts`) ou dépassement (`overstay.ts`, `kind: 'overstay'`) : la
 * commission (part plateforme / part hôte) et le grand-livre (`gmv`,
 * `platform_commission`, `owner_payable`), dans la transaction de l'appelant.
 * Commission = taux × total + frais fixe, plafonnée au total (part hôte ≥ 0).
 */
export async function recordSale(
  tx: Prisma.TransactionClient,
  sale: {
    reservationId: string;
    ownerId: string;
    total: number;
    terms: CommissionTerms;
    description: string;
    kind?: 'booking' | 'overstay';
  },
): Promise<void> {
  const { reservationId, ownerId, total, terms } = sale;
  const overstay = sale.kind === 'overstay';
  const commissionAmount = Math.min(total, Math.round((total * terms.rate + terms.fixedFee) * 100) / 100);
  const ownerPayout = Math.round((total - commissionAmount) * 100) / 100;
  await tx.commission.create({
    data: {
      ...(overstay ? { overstayReservationId: reservationId } : { reservationId }),
      ownerId,
      commissionAmount,
      platformAmount: commissionAmount,
      ownerPayoutAmount: ownerPayout,
      commissionRate: terms.rate,
      fixedFee: terms.fixedFee,
      status: 'pending',
    },
  });
  await recordLedger(
    tx,
    {
      entryType: 'payment',
      occurredAt: new Date(),
      reference: `${overstay ? 'OVS' : 'RES'}-${reservationId.slice(0, 8)}`,
      description: sale.description,
      ownerId,
      reservationId,
    },
    [
      { account: 'gmv', amount: total },
      { account: 'platform_commission', amount: commissionAmount },
      { account: 'owner_payable', amount: ownerPayout },
    ],
  );
}
