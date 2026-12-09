import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../http.js';
import { env } from '../env.js';
import { authenticate } from '../middleware/authenticate.js';
import { validateBody } from '../middleware/validate.js';
import { serializePass } from '../serializers.js';
import { recordAudit } from '../audit.js';
import { cancelPass, listMyPasses, passPaymentSecret, startPass } from '../passes.js';
import { withdrawPass, withWithdrawalState } from '../passWithdrawal.js';

/** Pass du cycliste connecté (lot B3). Le prix et l'activation sont décidés côté serveur. */
const router = Router();

// POST /api/passes — souscrit un pass mensuel ou annuel sur un site.
router.post(
  '/',
  authenticate,
  validateBody(
    z.object({
      plan_code: z.enum(['monthly', 'yearly']),
      concierge_id: z.string().uuid(),
      // Lot AM (L221-25) : demande expresse que le pass commence avant la fin du délai de rétractation.
      immediate_start: z.boolean().optional(),
    }),
  ),
  asyncHandler(async (req, res) => {
    const { pass, clientSecret, amount } = await startPass(req.user!.id, {
      planCode: req.body.plan_code,
      conciergeId: req.body.concierge_id,
      immediateStart: req.body.immediate_start === true,
    });
    await recordAudit({
      actorId: req.user!.id,
      action: 'pass.subscribe',
      targetType: 'pass',
      targetId: pass.id,
      metadata: { plan: req.body.plan_code, concierge_id: req.body.concierge_id, amount, immediate_start: true },
      ip: req.ip,
    });
    // La clé publique accompagne le client_secret : le front paie la 1re facture avec Elements.
    res.status(201).json({
      pass: serializePass(await withWithdrawalState(pass)),
      client_secret: clientSecret,
      publishable_key: clientSecret ? env.stripePublishableKey : null,
      amount,
    });
  }),
);

// GET /api/passes/mine
router.get(
  '/mine',
  authenticate,
  asyncHandler(async (req, res) => {
    const passes = await Promise.all((await listMyPasses(req.user!.id)).map(withWithdrawalState));
    res.json(passes.map((p) => serializePass(p)));
  }),
);

// POST /api/passes/:id/payment — reprend un paiement abandonné, ou règle un impayé avec une
// autre carte : rend de quoi rouvrir le formulaire de carte sur la facture ouverte.
router.post(
  '/:id/payment',
  authenticate,
  asyncHandler(async (req, res) => {
    const { clientSecret, amount } = await passPaymentSecret(req.user!.id, req.params.id);
    res.json({ client_secret: clientSecret, publishable_key: env.stripePublishableKey, amount });
  }),
);

// POST /api/passes/:id/cancel — fin de période (immédiate si jamais payé).
router.post(
  '/:id/cancel',
  authenticate,
  asyncHandler(async (req, res) => {
    const pass = await cancelPass(req.user!.id, req.params.id);
    await recordAudit({
      actorId: req.user!.id,
      action: 'pass.cancel',
      targetType: 'pass',
      targetId: pass.id,
      metadata: { status: pass.status },
      ip: req.ip,
    });
    res.json(serializePass(await withWithdrawalState(pass)));
  }),
);

// POST /api/passes/:id/withdraw — Lot AM : rétractation (14 jours) ou résiliation L215-1, effet
// immédiat, part non écoulée remboursée. Rejouable après une panne (mêmes montants).
router.post(
  '/:id/withdraw',
  authenticate,
  asyncHandler(async (req, res) => {
    const out = await withdrawPass(req.user!.id, req.params.id);
    await recordAudit({
      actorId: req.user!.id,
      action: 'pass.withdraw',
      targetType: 'pass',
      targetId: out.pass.id,
      metadata: { kind: out.kind, refunded: out.refunded, retained: out.retained, retry: !out.firstClaim },
      ip: req.ip,
    });
    res.json({ pass: serializePass(await withWithdrawalState(out.pass)), kind: out.kind, refunded: out.refunded, retained: out.retained });
  }),
);

export default router;
