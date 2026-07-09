import './types.js';
import express from 'express';
import cors from 'cors';
import { env } from './env.js';
import { errorHandler } from './middleware/error.js';
import authRoutes from './routes/auth.js';
import profileRoutes from './routes/profiles.js';
import conciergeRoutes from './routes/concierges.js';
import reservationRoutes from './routes/reservations.js';
import paymentRoutes, { stripeWebhookHandler } from './routes/payments.js';
import validationRoutes from './routes/validation.js';
import reviewRoutes from './routes/reviews.js';
import commissionRoutes from './routes/commissions.js';
import payoutRoutes from './routes/payouts.js';
import disputeRoutes from './routes/disputes.js';
import settingsRoutes from './routes/settings.js';
import adminRoutes from './routes/admin.js';
import uploadRoutes from './routes/uploads.js';

/** Builds the Express app (without listening) so it can be imported by tests. */
export function createApp() {
  const app = express();

  app.use(cors({ origin: env.corsOrigin, credentials: true }));

  // Stripe webhook needs the raw request body for signature verification, so it is
  // registered BEFORE the JSON body parser (which would otherwise consume the body).
  app.post('/api/payments/webhook', ...stripeWebhookHandler);

  app.use(express.json());

  // Serve uploaded images from local disk (self-hosted object storage).
  app.use('/uploads', express.static(env.uploadDir, { immutable: true, maxAge: '1y' }));

  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));

  app.use('/api/auth', authRoutes);
  app.use('/api/profiles', profileRoutes);
  app.use('/api/concierges', conciergeRoutes);
  app.use('/api/reservations', reservationRoutes);
  app.use('/api/payments', paymentRoutes);
  app.use('/api/validation', validationRoutes);
  app.use('/api/reviews', reviewRoutes);
  app.use('/api/commissions', commissionRoutes);
  app.use('/api/payouts', payoutRoutes);
  app.use('/api/disputes', disputeRoutes);
  app.use('/api/commission-settings', settingsRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/uploads', uploadRoutes);

  app.use((_req, res) => res.status(404).json({ error: 'Route introuvable' }));
  app.use(errorHandler);

  return app;
}

export const app = createApp();
