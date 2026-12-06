import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma.js';
import { env } from '../env.js';
import { asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { validateBody } from '../middleware/validate.js';
import { isAllowedPushEndpoint, MAX_PUSH_SUBSCRIPTIONS_PER_USER } from '../push.js';

const router = Router();

// GET /api/push/public-key — VAPID public key for the browser's PushManager.subscribe.
// Empty string when push is disabled (no VAPID configured); the client hides the toggle.
router.get('/public-key', (_req, res) => {
  res.json({ key: env.vapidPublicKey });
});

const subscribeSchema = z.object({
  endpoint: z
    .string()
    .max(2048)
    .refine(isAllowedPushEndpoint, { error: 'Adresse de notification non reconnue' }),
  keys: z.object({
    p256dh: z.string().min(1).max(200),
    auth: z.string().min(1).max(100),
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
    // Lot G (G1) : nombre d'appareils borné — les inscriptions les plus anciennes cèdent la place.
    const extra = await prisma.pushSubscription.findMany({
      where: { userId: req.user!.id },
      orderBy: { createdAt: 'desc' },
      skip: MAX_PUSH_SUBSCRIPTIONS_PER_USER,
      select: { id: true },
    });
    if (extra.length > 0) {
      await prisma.pushSubscription.deleteMany({ where: { id: { in: extra.map((e) => e.id) } } });
    }
    res.status(201).json({ ok: true });
  }),
);

const unsubscribeSchema = z.object({ endpoint: z.string().max(2048) });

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
