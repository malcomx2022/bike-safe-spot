import type { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';
import { env } from './env.js';
import { recordLedger } from './ledger.js';

export interface CommissionTerms {
  rate: number;
  fixedFee: number;
}

/** Taux de commission actif (version courante de `commission_settings`). */
export async function commissionTerms(): Promise<CommissionTerms> {
  const settings = await prisma.commissionSetting.findFirst({ where: { isActive: true } });
  return {
    rate: settings ? Number(settings.commissionRate) : env.defaultCommissionRate,
    fixedFee: settings ? Number(settings.fixedFee) : 0,
  };
}

/**
 * Seule écriture d'une vente encaissée — réservation ponctuelle (`settleReservation`) ou
 * période de pass (`passes.ts`) : la commission (part plateforme / part hôte) et le
 * grand-livre (`gmv`, `platform_commission`, `owner_payable`), dans la transaction de
 * l'appelant. Commission = taux × total + frais fixe, plafonnée au total (part hôte ≥ 0).
 */
export async function recordSale(
  tx: Prisma.TransactionClient,
  sale: { reservationId: string; ownerId: string; total: number; terms: CommissionTerms; description: string },
): Promise<void> {
  const { reservationId, ownerId, total, terms } = sale;
  const commissionAmount = Math.min(total, Math.round((total * terms.rate + terms.fixedFee) * 100) / 100);
  const ownerPayout = Math.round((total - commissionAmount) * 100) / 100;
  await tx.commission.create({
    data: {
      reservationId,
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
      reference: `RES-${reservationId.slice(0, 8)}`,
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
