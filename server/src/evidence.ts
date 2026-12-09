import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { env } from './env.js';
import { ApiError } from './http.js';
import { reencodeImage } from './images.js';
import { usingS3 } from './storage.js';

// Décision 2 — preuves privées (photo facultative d'une non-présentation).
//
// Contrairement aux photos des fiches (`storage.ts`, publiques sur /uploads ou S3_PUBLIC_URL),
// une preuve n'a **aucune URL** : elle est rangée dans EVIDENCE_DIR (hors de UPLOAD_DIR) ou
// dans un bucket privé (EVIDENCE_S3_BUCKET), et seule la route authentifiée
// `GET /api/reservations/:id/no-show-photo` (hôte du site ou admin) la relit, en flux.

/** Taille maximale d'une photo envoyée (avant ré-encodage). */
export const EVIDENCE_MAX_BYTES = 5 * 1024 * 1024;
/** Conservation : 30 jours après le constat, ou après la clôture d'un litige sur la réservation. */
export const EVIDENCE_RETENTION_DAYS = 30;
/** Formats acceptés : une photo d'emplacement, rien d'autre (ni GIF, ni WebP, ni SVG). */
export const EVIDENCE_MIME = new Set(['image/jpeg', 'image/png']);

const EXT: Record<string, string> = { 'image/jpeg': '.jpg', 'image/png': '.png' };
const KEY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png)$/;

/**
 * Décode et ré-encode la photo (`reencodeImage`) : toutes les métadonnées tombent — EXIF,
 * position GPS, modèle d'appareil, date —, le format est lu dans les pixels et non dans le
 * type déclaré, un fichier qui n'est pas une image est refusé (400).
 */
export async function reencodeEvidence(input: Buffer): Promise<{ buffer: Buffer; mimetype: string }> {
  const clean = await reencodeImage(input);
  if (!EVIDENCE_MIME.has(clean.mimetype)) {
    throw new ApiError(400, 'Photo au format JPEG ou PNG attendue');
  }
  return clean;
}

/** Un dossier de preuves sous UPLOAD_DIR serait servi par express.static : refusé. */
function evidenceDir(): string {
  const dir = env.evidenceDir;
  const uploads = env.uploadDir;
  const rel = path.relative(uploads, dir);
  if (dir === uploads || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
    throw new Error('EVIDENCE_DIR ne doit pas se trouver sous UPLOAD_DIR (servi publiquement)');
  }
  return dir;
}

type S3Module = typeof import('@aws-sdk/client-s3');
let s3Ready: Promise<{
  client: import('@aws-sdk/client-s3').S3Client;
  Put: S3Module['PutObjectCommand'];
  Get: S3Module['GetObjectCommand'];
  Delete: S3Module['DeleteObjectCommand'];
}> | null = null;

async function evidenceS3() {
  if (!s3Ready) {
    s3Ready = (async () => {
      if (!env.evidenceS3Bucket) {
        throw new Error('STORAGE_DRIVER=s3 exige EVIDENCE_S3_BUCKET (bucket privé des preuves)');
      }
      if (env.evidenceS3Bucket === env.s3Bucket) {
        throw new Error('EVIDENCE_S3_BUCKET doit être distinct de S3_BUCKET (public)');
      }
      const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = await import('@aws-sdk/client-s3');
      const client = new S3Client({
        region: env.s3Region,
        endpoint: env.s3Endpoint || undefined,
        forcePathStyle: env.s3ForcePathStyle,
        credentials: env.s3AccessKeyId
          ? { accessKeyId: env.s3AccessKeyId, secretAccessKey: env.s3SecretAccessKey }
          : undefined,
      });
      return { client, Put: PutObjectCommand, Get: GetObjectCommand, Delete: DeleteObjectCommand };
    })();
  }
  return s3Ready;
}

/** Range une preuve déjà ré-encodée ; renvoie sa clé (jamais une URL). */
export async function putEvidence(buffer: Buffer, mimetype: string): Promise<string> {
  const key = `${randomUUID()}${EXT[mimetype] ?? '.jpg'}`;
  if (usingS3()) {
    const { client, Put } = await evidenceS3();
    await client.send(new Put({ Bucket: env.evidenceS3Bucket, Key: key, Body: buffer, ContentType: mimetype }));
    return key;
  }
  const dir = evidenceDir();
  await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
  await fs.promises.writeFile(path.join(dir, key), buffer, { mode: 0o600 });
  return key;
}

/** Test de la page Intégrations (admin) : le stockage privé des preuves est joignable et inscriptible. */
export async function probeEvidenceStorage(): Promise<void> {
  if (usingS3()) {
    const { client } = await evidenceS3();
    const { HeadBucketCommand } = await import('@aws-sdk/client-s3');
    await client.send(new HeadBucketCommand({ Bucket: env.evidenceS3Bucket }));
    return;
  }
  const dir = evidenceDir();
  await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
  await fs.promises.access(dir, fs.constants.W_OK);
}

function checkedKey(key: string): string {
  if (!KEY_PATTERN.test(key)) throw new ApiError(404, 'Photo introuvable');
  return key;
}

export const evidenceContentType = (key: string) => (key.endsWith('.png') ? 'image/png' : 'image/jpeg');

/** Ouvre une preuve en lecture (flux), ou 404 si elle n'existe plus. */
export async function openEvidence(key: string): Promise<Readable> {
  checkedKey(key);
  if (usingS3()) {
    const { client, Get } = await evidenceS3();
    try {
      const out = await client.send(new Get({ Bucket: env.evidenceS3Bucket, Key: key }));
      return out.Body as Readable;
    } catch {
      throw new ApiError(404, 'Photo introuvable');
    }
  }
  const file = path.join(evidenceDir(), key);
  try {
    await fs.promises.access(file);
  } catch {
    throw new ApiError(404, 'Photo introuvable');
  }
  return fs.createReadStream(file);
}

/** Supprime une preuve ; déjà absente compte comme supprimée. */
export async function deleteEvidence(key: string): Promise<void> {
  if (!KEY_PATTERN.test(key)) return;
  if (usingS3()) {
    const { client, Delete } = await evidenceS3();
    await client.send(new Delete({ Bucket: env.evidenceS3Bucket, Key: key }));
    return;
  }
  try {
    await fs.promises.unlink(path.join(evidenceDir(), key));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
}
