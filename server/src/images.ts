import sharp from 'sharp';
import { ApiError } from './http.js';

// Upper bound on either dimension of a stored image. Larger uploads are scaled down (never
// up). sharp also enforces a default input-pixel limit (~268 MP) that rejects decompression
// bombs before this resize runs.
const MAX_DIMENSION = 4000;

// The raster formats we accept, mapped from sharp's detected format to the stored MIME type.
// Anything else (notably SVG, which sharp can rasterize but which is an XSS vector) is refused.
const FORMAT_MIME: Record<string, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
};

export interface ReencodedImage {
  buffer: Buffer;
  mimetype: string;
}

/**
 * Decodes an uploaded image and re-encodes it into a clean, normalized file (T — tampering).
 * Re-encoding:
 *  - proves the bytes are a real raster image — a non-image or polyglot (image + appended
 *    HTML/JS) either fails to decode (→ 400) or is rebuilt from pixels only, dropping the
 *    smuggled payload;
 *  - strips ALL metadata (EXIF/GPS, colour profiles, comments) — sharp omits it by default;
 *  - trusts the format detected from the pixels, not the client-declared MIME type;
 *  - bounds the dimensions to guard against decompression bombs.
 * Returns the re-encoded buffer and its true MIME type.
 */
export async function reencodeImage(input: Buffer): Promise<ReencodedImage> {
  // `animated: true` keeps every frame of animated GIF/WebP; single-frame images are unaffected.
  const image = sharp(input, { animated: true, failOn: 'none' });

  let format: string | undefined;
  try {
    format = (await image.metadata()).format;
  } catch {
    throw new ApiError(400, 'Image invalide ou corrompue');
  }
  if (!format || !(format in FORMAT_MIME)) {
    throw new ApiError(400, 'Format d’image non supporté (jpeg, png, webp ou gif attendu)');
  }

  // Auto-orient still images from their EXIF orientation (then the tag is dropped). Skip for
  // GIF — rotate is not supported on multi-frame images.
  let pipeline = format === 'gif' ? image : image.rotate();
  pipeline = pipeline.resize({
    width: MAX_DIMENSION,
    height: MAX_DIMENSION,
    fit: 'inside',
    withoutEnlargement: true,
  });

  let buffer: Buffer;
  try {
    switch (format) {
      case 'jpeg':
        buffer = await pipeline.jpeg({ quality: 82 }).toBuffer();
        break;
      case 'png':
        buffer = await pipeline.png().toBuffer();
        break;
      case 'webp':
        buffer = await pipeline.webp().toBuffer();
        break;
      default:
        buffer = await pipeline.gif().toBuffer();
        break;
    }
  } catch {
    throw new ApiError(400, 'Image invalide ou corrompue');
  }
  return { buffer, mimetype: FORMAT_MIME[format] };
}
