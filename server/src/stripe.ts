import Stripe from 'stripe';
import { env, stripeEnabled } from './env.js';

// Lazily instantiated Stripe client. When no secret key is configured the API
// runs in "mock mode" and this stays null (see server/README.md).
let client: Stripe | null = null;

/** Délai d'un appel Stripe (Lot Y) — tient, nouvel essai compris, dans les transactions de 60 s. */
export const STRIPE_TIMEOUT_MS = 20_000;
export const STRIPE_MAX_NETWORK_RETRIES = 1;

export function getStripe(): Stripe | null {
  if (!stripeEnabled()) return null;
  if (!client) {
    // Lot Y : un remboursement appelle Stripe sous verrou, dans une transaction de 60 s. Les
    // valeurs par défaut du SDK (80 s, 2 nouveaux essais) dépassaient ce délai : la transaction
    // échouait après un remboursement émis. Au pire ici : 2 × 20 s + attente entre essais.
    client = new Stripe(env.stripeSecretKey, { timeout: STRIPE_TIMEOUT_MS, maxNetworkRetries: STRIPE_MAX_NETWORK_RETRIES });
  }
  return client;
}
