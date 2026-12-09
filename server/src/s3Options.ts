import type { S3ClientConfig } from '@aws-sdk/client-s3';
import { env } from './env.js';

/**
 * Lot AJ (E1) — délai d'un appel S3 (images publiques, preuves privées, test de l'intégration).
 * Sans délai, le SDK attend sans fin une réponse qui ne vient pas : un envoi d'image ou la lecture
 * d'une photo de constat gardait la requête (et sa connexion) ouverte jusqu'à la coupure du proxy.
 * Comme Resend et le push (Lot AE) : tout appel à un service externe a un délai.
 */
export const S3_TIMEOUT_MS = 10_000;
export const S3_CONNECTION_TIMEOUT_MS = 3_000;
/** Un essai puis un nouvel essai au plus : au pire ~2 × S3_TIMEOUT_MS. */
export const S3_MAX_ATTEMPTS = 2;

/** Configuration commune des clients S3 (`storage.ts` — dont le test de la page Intégrations —, `evidence.ts`). */
export function s3ClientOptions(): S3ClientConfig {
  return {
    region: env.s3Region,
    endpoint: env.s3Endpoint || undefined,
    forcePathStyle: env.s3ForcePathStyle,
    credentials: env.s3AccessKeyId
      ? { accessKeyId: env.s3AccessKeyId, secretAccessKey: env.s3SecretAccessKey }
      : undefined,
    maxAttempts: S3_MAX_ATTEMPTS,
    requestHandler: { requestTimeout: S3_TIMEOUT_MS, connectionTimeout: S3_CONNECTION_TIMEOUT_MS },
  };
}
