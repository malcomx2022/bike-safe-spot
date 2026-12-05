import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../src/env.js';

// Capture what the (mocked) S3 client is asked to send.
const sent: Array<{ Bucket: string; Key: string; ContentType?: string; op?: string }> = [];

vi.mock('@aws-sdk/client-s3', () => {
  class PutObjectCommand {
    input: { Bucket: string; Key: string; ContentType: string };
    constructor(input: { Bucket: string; Key: string; ContentType: string }) {
      this.input = input;
    }
  }
  class DeleteObjectCommand {
    input: { Bucket: string; Key: string; op: string };
    constructor(input: { Bucket: string; Key: string }) {
      this.input = { ...input, op: 'delete' };
    }
  }
  class S3Client {
    async send(cmd: PutObjectCommand | DeleteObjectCommand) {
      sent.push(cmd.input);
      return {};
    }
  }
  return { S3Client, PutObjectCommand, DeleteObjectCommand };
});

// Smallest valid PNG (1x1 transparent pixel).
const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

const original = {
  storageDriver: env.storageDriver,
  s3Bucket: env.s3Bucket,
  s3PublicUrl: env.s3PublicUrl,
};

afterEach(() => {
  env.storageDriver = original.storageDriver;
  env.s3Bucket = original.s3Bucket;
  env.s3PublicUrl = original.s3PublicUrl;
  sent.length = 0;
});

describe('storage.putImage', () => {
  it('writes to disk and returns a /uploads path with the right extension (local driver)', async () => {
    const { putImage } = await import('../src/storage.js');
    env.storageDriver = 'local';

    const url = await putImage(PNG_1PX, 'image/png');
    expect(url).toMatch(/^\/uploads\/[\w-]+\.png$/);

    const onDisk = path.join(env.uploadDir, path.basename(url));
    expect(fs.existsSync(onDisk)).toBe(true);
    fs.unlinkSync(onDisk);
  });

  it('uploads to the bucket and returns an absolute public URL (s3 driver)', async () => {
    const { putImage } = await import('../src/storage.js');
    env.storageDriver = 's3';
    env.s3Bucket = 'photos';
    env.s3PublicUrl = 'https://cdn.example.com/';

    const url = await putImage(PNG_1PX, 'image/webp');
    // Trailing slash on S3_PUBLIC_URL is normalised (no double slash).
    expect(url).toMatch(/^https:\/\/cdn\.example\.com\/[\w-]+\.webp$/);

    expect(sent).toHaveLength(1);
    expect(sent[0].Bucket).toBe('photos');
    expect(sent[0].ContentType).toBe('image/webp');
    expect(sent[0].Key).toBe(path.basename(url));
  });
});

describe('storage.deleteImage', () => {
  it('supprime le fichier local écrit par putImage, et tolère un fichier déjà absent', async () => {
    const { putImage, deleteImage } = await import('../src/storage.js');
    env.storageDriver = 'local';
    const url = await putImage(PNG_1PX, 'image/png');
    const onDisk = path.join(env.uploadDir, path.basename(url));
    expect(await deleteImage(url)).toBe(true);
    expect(fs.existsSync(onDisk)).toBe(false);
    expect(await deleteImage(url)).toBe(true);
  });

  it('ne touche à rien d’autre que ses propres clés (URL externe, chemin fabriqué)', async () => {
    const { deleteImage } = await import('../src/storage.js');
    env.storageDriver = 'local';
    expect(await deleteImage('https://example.com/photo.jpg')).toBe(false);
    expect(await deleteImage('/uploads/../.env')).toBe(false);
    expect(await deleteImage('/uploads/x.png')).toBe(false);
  });

  it('supprime l’objet du bucket (driver s3)', async () => {
    const { putImage, deleteImage } = await import('../src/storage.js');
    env.storageDriver = 's3';
    env.s3Bucket = 'photos';
    env.s3PublicUrl = 'https://cdn.example.com';
    const url = await putImage(PNG_1PX, 'image/png');
    expect(await deleteImage(url)).toBe(true);
    expect(sent.at(-1)).toEqual({ Bucket: 'photos', Key: path.basename(url), op: 'delete' });
    expect(await deleteImage('https://autre.example.com/' + path.basename(url))).toBe(false);
  });
});
