import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma.js';
import { env } from '../env.js';
import { asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { validateBody } from '../middleware/validate.js';

const router = Router();

// GET /api/push/public-key — VAPID public key for the browser's PushManager.subscribe.
// Empty string when push is disabled (no VAPID configured); the client hides the toggle.
router.get('/public-key', (_req, res) => {
  res.json({ key: env.vapidPublicKey });
});

const subscribeSchema = z.object({
  endpoint: z.string().url(),
  keys: z.object({
    p256dh: z.string().min(1),
    auth: z.string().min(1),
  }),
});

// POST /api/push/subscribe — register (or refresh) this device's push subscription.
router.post(
  '/subscribe',
  authenticate,
  validateBody(subscribeSchema),
  asyncHandler(async (req, res) => {
    const { endpoint, keys } = req.body as z.infer<typeof subscribeSchema>;
    await prisma.pushSubscription.upsert({
      where: { endpoint },
      create: { userId: req.user!.id, endpoint, p256dh: keys.p256dh, auth: keys.auth },
      // Re-point the endpoint to the current user and refresh its keys.
      update: { userId: req.user!.id, p256dh: keys.p256dh, auth: keys.auth },
    });
    res.status(201).json({ ok: true });
  }),
);

const unsubscribeSchema = z.object({ endpoint: z.string().url() });

// POST /api/push/unsubscribe — remove this device's subscription (only your own).
router.post(
  '/unsubscribe',
  authenticate,
  validateBody(unsubscribeSchema),
  asyncHandler(async (req, res) => {
    const { endpoint } = req.body as z.infer<typeof unsubscribeSchema>;
    await prisma.pushSubscription.deleteMany({ where: { endpoint, userId: req.user!.id } });
    res.json({ ok: true });
  }),
);

export default router;
