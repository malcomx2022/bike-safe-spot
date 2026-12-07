import { Router } from 'express';
import multer from 'multer';
import { env } from '../env.js';
import { ApiError, asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/authorize.js';
import { putImage } from '../storage.js';
import { reencodeImage } from '../images.js';
import { prisma } from '../prisma.js';

/**
 * Lot N : un compte envoie au plus `UPLOAD_DAILY_MAX` images par 24 h glissantes (le stockage
 * n'était borné par rien). Une image jamais rattachée à une fiche est purgée
 * (`purgeOrphanUploads`, `retention.ts`).
 */
export const UPLOAD_DAILY_MAX = 60;
const DAY_MS = 24 * 3_600_000;

const router = Router();

// Allowed image MIME types.
const ALLOWED = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

// Buffer files in memory, then hand them to the storage driver (local disk or S3/MinIO).
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.uploadMaxBytes, files: 8 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED.has(file.mimetype)) return cb(null, true);
    cb(new ApiError(400, 'Format d’image non supporté (jpeg, png, webp ou gif attendu)'));
  },
});

// POST /api/uploads/images — owner/admin uploads one or more images.
// Returns the public paths ({ urls: ['/uploads/<file>'] }) to store in a concierge's `images`.
router.post(
  '/images',
  authenticate,
  requireRole('owner', 'admin'),
  (req, res, next) => {
    upload.array('files', 8)(req, res, (err: unknown) => {
      if (err instanceof multer.MulterError) {
        const message =
          err.code === 'LIMIT_FILE_SIZE'
            ? `Image trop volumineuse (max ${Math.round(env.uploadMaxBytes / (1024 * 1024))} Mo)`
            : err.code === 'LIMIT_FILE_COUNT'
              ? 'Trop d’images envoyées (8 maximum)'
              : 'Envoi du fichier impossible';
        return next(new ApiError(400, message));
      }
      if (err) return next(err);
      next();
    });
  },
  asyncHandler(async (req, res) => {
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    if (files.length === 0) throw new ApiError(400, 'Aucun fichier reçu');
    const recent = await prisma.uploadedImage.count({
      where: { uploaderId: req.user!.id, createdAt: { gte: new Date(Date.now() - DAY_MS) } },
    });
    if (recent + files.length > UPLOAD_DAILY_MAX) {
      throw new ApiError(429, `Trop d’images envoyées aujourd’hui (${UPLOAD_DAILY_MAX} par 24 h) : réessayez plus tard`);
    }
    // Re-encode every image server-side before storing: this rejects non-images/polyglots,
    // strips metadata, and trusts the real format over the client-declared MIME type.
    const urls = await Promise.all(
      files.map(async (f) => {
        const clean = await reencodeImage(f.buffer);
        const ref = await putImage(clean.buffer, clean.mimetype);
        await prisma.uploadedImage.create({ data: { ref, uploaderId: req.user!.id } });
        return ref;
      }),
    );
    res.status(201).json({ urls });
  }),
);

export default router;
