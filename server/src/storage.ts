import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { env } from './env.js';

// MIME → file extension for stored images.
const EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

export function usingS3(): boolean {
  return env.storageDriver === 's3';
}

// Lazily-created S3 client + command module, so the AWS SDK is only loaded when the
// s3 driver is actually used (local/dev/test never import it).
type S3Module = typeof import('@aws-sdk/client-s3');
let s3Ready: Promise<{
  client: import('@aws-sdk/client-s3').S3Client;
  PutObjectCommand: S3Module['PutObjectCommand'];
  DeleteObjectCommand: S3Module['DeleteObjectCommand'];
}> | null = null;

async function getS3() {
  if (!s3Ready) {
    s3Ready = (async () => {
      if (!env.s3Bucket || !env.s3PublicUrl) {
        throw new Error('STORAGE_DRIVER=s3 requires S3_BUCKET and S3_PUBLIC_URL');
      }
      const { S3Client, PutObjectCommand, DeleteObjectCommand } = await import('@aws-sdk/client-s3');
      const client = new S3Client({
        region: env.s3Region,
        endpoint: env.s3Endpoint || undefined,
        forcePathStyle: env.s3ForcePathStyle,
        credentials: env.s3AccessKeyId
          ? { accessKeyId: env.s3AccessKeyId, secretAccessKey: env.s3SecretAccessKey }
          : undefined,
      });
      return { client, PutObjectCommand, DeleteObjectCommand };
    })();
  }
  return s3Ready;
}

/**
 * Stores an image and returns its public reference:
 * - local driver: writes to `UPLOAD_DIR` and returns a relative `/uploads/<key>` path
 *   (served by express.static; resolved to an absolute URL by the frontend's assetUrl).
 * - s3 driver: uploads to the bucket and returns an absolute `S3_PUBLIC_URL/<key>` URL.
 */
export async function putImage(buffer: Buffer, mimetype: string): Promise<string> {
  const key = `${randomUUID()}${EXT[mimetype] ?? ''}`;

  if (usingS3()) {
    const { client, PutObjectCommand } = await getS3();
    await client.send(
      new PutObjectCommand({ Bucket: env.s3Bucket, Key: key, Body: buffer, ContentType: mimetype }),
    );
    return `${env.s3PublicUrl.replace(/\/$/, '')}/${key}`;
  }

  fs.mkdirSync(env.uploadDir, { recursive: true });
  await fs.promises.writeFile(path.join(env.uploadDir, key), buffer);
  return `/uploads/${key}`;
}

/**
 * Test de la page Intégrations (admin) : le stockage des images est joignable et inscriptible.
 * S3 : HeadBucket (lecture seule). Disque : le dossier existe (créé comme au premier envoi).
 */
export async function probeImageStorage(): Promise<void> {
  if (usingS3()) {
    const { client } = await getS3();
    const { HeadBucketCommand } = await import('@aws-sdk/client-s3');
    await client.send(new HeadBucketCommand({ Bucket: env.s3Bucket }));
    return;
  }
  await fs.promises.mkdir(env.uploadDir, { recursive: true });
  await fs.promises.access(env.uploadDir, fs.constants.W_OK);
}

/** Clé produite par `putImage` : un UUID et une extension connue, rien d'autre (pas de `../`). */
const KEY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp|gif)$/;

/**
 * Clé de stockage d'une référence rendue par `putImage` avec le driver actif, ou null pour
 * toute autre valeur (URL externe, chemin fabriqué) : on ne supprime que ce qu'on a écrit.
 */
export function imageKey(ref: string): string | null {
  let key: string | null = null;
  if (usingS3()) {
    const base = `${env.s3PublicUrl.replace(/\/$/, '')}/`;
    if (env.s3PublicUrl && ref.startsWith(base)) key = ref.slice(base.length);
  } else if (ref.startsWith('/uploads/')) {
    key = ref.slice('/uploads/'.length);
  }
  return key && KEY_PATTERN.test(key) ? key : null;
}

/**
 * Supprime une image écrite par `putImage` (disque local ou objet S3). Renvoie false pour une
 * référence qui n'est pas la nôtre ; un fichier déjà absent compte comme supprimé.
 */
export async function deleteImage(ref: string): Promise<boolean> {
  const key = imageKey(ref);
  if (!key) return false;
  if (usingS3()) {
    const { client, DeleteObjectCommand } = await getS3();
    await client.send(new DeleteObjectCommand({ Bucket: env.s3Bucket, Key: key }));
    return true;
  }
  try {
    await fs.promises.unlink(path.join(env.uploadDir, key));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  return true;
}
