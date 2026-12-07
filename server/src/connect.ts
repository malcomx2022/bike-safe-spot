import { prisma } from './prisma.js';
import { getStripe } from './stripe.js';
import { logger } from './logger.js';

/**
 * Lot L : un compte Connect de l'hôte peut recevoir un virement de la plateforme quand il
 * accepte les virements (`capabilities.transfers` actif) et que ses versements vers sa banque
 * sont ouverts (`payouts_enabled`). Sans capacité `transfers` connue (ancien compte, objet
 * partiel), seul `payouts_enabled` décide.
 */
export function connectAccountReady(account: {
  payouts_enabled?: boolean | null;
  capabilities?: { transfers?: string | null } | null;
}): boolean {
  const transfers = account.capabilities?.transfers;
  return Boolean(account.payouts_enabled) && (transfers == null || transfers === 'active');
}

/**
 * Cache a Stripe Connect account's readiness onto the owner's profile (`payoutsEnabled`).
 * Called from the `account.updated` webhook (connected-accounts endpoint) and by
 * `refreshConnectAccount`. Returns the number of profiles updated (0 if the account is unknown).
 */
export async function syncConnectAccount(accountId: string, payoutsEnabled: boolean): Promise<number> {
  const result = await prisma.profile.updateMany({
    where: { stripeAccountId: accountId },
    data: { payoutsEnabled },
  });
  return result.count;
}

/**
 * Lot L : relit le compte Connect de l'hôte chez Stripe et met le cache à jour. Le webhook
 * `account.updated` n'arrive que sur un point de réception « comptes connectés » distinct :
 * sans lui, le cache restait à `false` et aucun virement ne partait. Appelé au retour de
 * l'inscription (`GET /payouts/connect/status`) et avant un virement refusé par le cache.
 * Échec Stripe ⇒ le cache est gardé (jamais d'activation sans réponse de Stripe).
 */
export async function refreshConnectAccount(ownerId: string): Promise<boolean> {
  const profile = await prisma.profile.findUnique({
    where: { id: ownerId },
    select: { stripeAccountId: true, payoutsEnabled: true },
  });
  const stripe = getStripe();
  if (!stripe || !profile?.stripeAccountId) return Boolean(profile?.payoutsEnabled);
  try {
    const account = await stripe.accounts.retrieve(profile.stripeAccountId);
    const ready = connectAccountReady(account);
    if (ready !== profile.payoutsEnabled) await syncConnectAccount(profile.stripeAccountId, ready);
    return ready;
  } catch (err) {
    logger.warn('connect.refresh_failed', {
      owner_id: ownerId,
      error: err instanceof Error ? err.message : String(err),
    });
    return profile.payoutsEnabled;
  }
}
