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
let s3Ready: Promise<{ client: import('@aws-sdk/client-s3').S3Client; PutObjectCommand: typeof import('@aws-sdk/client-s3').PutObjectCommand }> | null = null;

async function getS3() {
  if (!s3Ready) {
    s3Ready = (async () => {
      if (!env.s3Bucket || !env.s3PublicUrl) {
        throw new Error('STORAGE_DRIVER=s3 requires S3_BUCKET and S3_PUBLIC_URL');
      }
      const { S3Client, PutObjectCommand } = await import('@aws-sdk/client-s3');
      const client = new S3Client({
        region: env.s3Region,
        endpoint: env.s3Endpoint || undefined,
        forcePathStyle: env.s3ForcePathStyle,
        credentials: env.s3AccessKeyId
          ? { accessKeyId: env.s3AccessKeyId, secretAccessKey: env.s3SecretAccessKey }
          : undefined,
      });
      return { client, PutObjectCommand };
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
