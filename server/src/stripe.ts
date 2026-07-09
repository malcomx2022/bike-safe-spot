import Stripe from 'stripe';
import { env, stripeEnabled } from './env.js';

// Lazily instantiated Stripe client. When no secret key is configured the API
// runs in "mock mode" and this stays null (see server/README.md).
let client: Stripe | null = null;

export function getStripe(): Stripe | null {
  if (!stripeEnabled()) return null;
  if (!client) {
    client = new Stripe(env.stripeSecretKey);
  }
  return client;
}
