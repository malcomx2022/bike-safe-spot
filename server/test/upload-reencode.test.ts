import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { api, auth, signup } from './helpers.js';
import { env } from '../src/env.js';
import { reencodeImage } from '../src/images.js';

const solidPng = (size = 8) =>
  sharp({ create: { width: size, height: size, channels: 3, background: { r: 10, g: 20, b: 30 } } })
    .png()
    .toBuffer();

const written: string[] = [];
afterAll(() => {
  for (const rel of written) {
    try {
      fs.unlinkSync(path.join(env.uploadDir, path.basename(rel)));
    } catch {
      /* ignore */
    }
  }
});

describe('T4 — uploaded images are re-encoded (reencodeImage)', () => {
  it('re-encodes a valid PNG and reports the true MIME type', async () => {
    const png = await solidPng();
    const out = await reencodeImage(png);
    expect(out.mimetype).toBe('image/png');
    const meta = await sharp(out.buffer).metadata();
    expect(meta.format).toBe('png');
  });

  it('strips EXIF metadata', async () => {
    const base = await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: 1, g: 2, b: 3 } } })
      .jpeg()
      .toBuffer();
    const withExif = await sharp(base).withExif({ IFD0: { Copyright: 'SECRET-MARK' } }).toBuffer();
    expect((await sharp(withExif).metadata()).exif).toBeTruthy(); // sanity: input has EXIF

    const out = await reencodeImage(withExif);
    expect((await sharp(out.buffer).metadata()).exif).toBeFalsy(); // stripped
    expect(out.buffer.includes(Buffer.from('SECRET-MARK'))).toBe(false);
  });

  it('drops an appended polyglot payload', async () => {
    const png = await solidPng();
    const payload = Buffer.from('<script>alert(document.cookie)</script>');
    const polyglot = Buffer.concat([png, payload]);
    const out = await reencodeImage(polyglot);
    // The re-encoded image is rebuilt from pixels — the trailing script is gone.
    expect(out.buffer.includes(payload)).toBe(false);
    expect((await sharp(out.buffer).metadata()).format).toBe('png');
  });

  it('rejects a non-image buffer', async () => {
    await expect(reencodeImage(Buffer.from('this is definitely not an image'))).rejects.toMatchObject({
      status: 400,
    });
  });

  it('rejects an SVG (rasterizable but an XSS vector)', async () => {
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>',
    );
    await expect(reencodeImage(svg)).rejects.toMatchObject({ status: 400 });
  });
});

describe('T4 — upload endpoint validates content, not just the declared MIME', () => {
  it('rejects bytes that are not really an image even with an image MIME type', async () => {
    const owner = await signup('owner');
    const res = await api()
      .post('/api/uploads/images')
      .set(auth(owner.token))
      // Content-Type claims PNG, but the body is garbage — passes the MIME filter, fails re-encode.
      .attach('files', Buffer.from('GIF-looking? no. just text.'), {
        filename: 'fake.png',
        contentType: 'image/png',
      });
    expect(res.status).toBe(400);
  });

  it('stores a genuine image (re-encoded) and serves it back', async () => {
    const owner = await signup('owner');
    const png = await solidPng(16);
    const res = await api()
      .post('/api/uploads/images')
      .set(auth(owner.token))
      .attach('files', png, { filename: 'real.png', contentType: 'image/png' });
    expect(res.status).toBe(201);
    const url = res.body.urls[0] as string;
    written.push(url);
    const served = await api().get(url);
    expect(served.status).toBe(200);
    expect(served.headers['content-type']).toContain('image/png');
  });
});
