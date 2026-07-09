import { prisma } from './prisma.js';

/**
 * Cache a Stripe Connect account's `payouts_enabled` onto the owner's profile.
 * Called from the `account.updated` webhook so `/payouts/connect/status` and
 * disbursement can rely on a fresh cached flag instead of a live Stripe read.
 * Returns the number of profiles updated (0 if the account is unknown).
 */
export async function syncConnectAccount(accountId: string, payoutsEnabled: boolean): Promise<number> {
  const result = await prisma.profile.updateMany({
    where: { stripeAccountId: accountId },
    data: { payoutsEnabled },
  });
  return result.count;
}
