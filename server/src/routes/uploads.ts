import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { env } from '../env.js';
import { ApiError, asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/authorize.js';

const router = Router();

// Allowed image types mapped to their canonical file extension.
const ALLOWED: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

// Ensure the upload directory exists at startup so writes don't race on first upload.
fs.mkdirSync(env.uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, env.uploadDir),
  filename: (_req, file, cb) => {
    const ext = ALLOWED[file.mimetype] ?? path.extname(file.originalname).toLowerCase();
    cb(null, `${randomUUID()}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: env.uploadMaxBytes, files: 8 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED[file.mimetype]) return cb(null, true);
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
    const urls = files.map((f) => `/uploads/${f.filename}`);
    res.status(201).json({ urls });
  }),
);

export default router;
