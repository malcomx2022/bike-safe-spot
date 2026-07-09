import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { api, auth, signup } from './helpers.js';
import { env } from '../src/env.js';

// Smallest valid PNG (1x1 transparent pixel).
const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

const written: string[] = [];
afterAll(() => {
  // Clean up files this suite created so the upload dir doesn't accumulate.
  for (const rel of written) {
    try {
      fs.unlinkSync(path.join(env.uploadDir, path.basename(rel)));
    } catch {
      /* ignore */
    }
  }
});

describe('image uploads', () => {
  it('accepts an image from an owner and serves it back', async () => {
    const owner = await signup('owner');
    const res = await api()
      .post('/api/uploads/images')
      .set(auth(owner.token))
      .attach('files', PNG_1PX, { filename: 'photo.png', contentType: 'image/png' });

    expect(res.status).toBe(201);
    expect(Array.isArray(res.body.urls)).toBe(true);
    expect(res.body.urls).toHaveLength(1);
    const url = res.body.urls[0] as string;
    written.push(url);
    expect(url).toMatch(/^\/uploads\/[\w-]+\.png$/);

    // The file is served statically at the returned path.
    const served = await api().get(url);
    expect(served.status).toBe(200);
    expect(served.headers['content-type']).toContain('image/png');
  });

  it('accepts multiple images at once', async () => {
    const owner = await signup('owner');
    const res = await api()
      .post('/api/uploads/images')
      .set(auth(owner.token))
      .attach('files', PNG_1PX, { filename: 'a.png', contentType: 'image/png' })
      .attach('files', PNG_1PX, { filename: 'b.png', contentType: 'image/png' });

    expect(res.status).toBe(201);
    expect(res.body.urls).toHaveLength(2);
    written.push(...res.body.urls);
  });

  it('rejects a non-image file', async () => {
    const owner = await signup('owner');
    const res = await api()
      .post('/api/uploads/images')
      .set(auth(owner.token))
      .attach('files', Buffer.from('not an image'), { filename: 'evil.txt', contentType: 'text/plain' });

    expect(res.status).toBe(400);
  });

  it('rejects an unauthenticated upload', async () => {
    const res = await api()
      .post('/api/uploads/images')
      .attach('files', PNG_1PX, { filename: 'photo.png', contentType: 'image/png' });
    expect(res.status).toBe(401);
  });

  it('forbids a cyclist from uploading', async () => {
    const cyclist = await signup('cyclist');
    const res = await api()
      .post('/api/uploads/images')
      .set(auth(cyclist.token))
      .attach('files', PNG_1PX, { filename: 'photo.png', contentType: 'image/png' });
    expect(res.status).toBe(403);
  });
});
