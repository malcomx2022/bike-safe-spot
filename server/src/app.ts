import './zodLocale.js';
import './types.js';
import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { env } from './env.js';
import { prisma } from './prisma.js';
import { asyncHandler } from './http.js';
import { errorHandler } from './middleware/error.js';
import { requestContext } from './middleware/requestContext.js';
import { globalLimiter, authLimiter } from './middleware/rateLimit.js';
import { metricsMiddleware, metricsHandler } from './metrics.js';
import authRoutes from './routes/auth.js';
import profileRoutes from './routes/profiles.js';
import conciergeRoutes from './routes/concierges.js';
import reservationRoutes from './routes/reservations.js';
import paymentRoutes, { stripeWebhookHandler } from './routes/payments.js';
import validationRoutes from './routes/validation.js';
import reviewRoutes from './routes/reviews.js';
import commissionRoutes from './routes/commissions.js';
import payoutRoutes from './routes/payouts.js';
import jobRoutes from './routes/jobs.js';
import complianceRoutes from './routes/compliance.js';
import reportRoutes from './routes/reports.js';
import penaltyRoutes from './routes/penalties.js';
import disputeRoutes from './routes/disputes.js';
import settingsRoutes from './routes/settings.js';
import configRoutes from './routes/config.js';
import employerLeadRoutes from './routes/employerLeads.js';
import hostLeadRoutes from './routes/hostLeads.js';
import organizationRoutes from './routes/organizations.js';
import passRoutes from './routes/passes.js';
import operatorRoutes from './routes/operator.js';
import accessRoutes from './routes/access.js';
import adminRoutes from './routes/admin.js';
import ownerRoutes from './routes/owner.js';
import uploadRoutes from './routes/uploads.js';
import pushRoutes from './routes/push.js';

/** Builds the Express app (without listening) so it can be imported by tests. */
export function createApp() {
  const app = express();

  app.set('trust proxy', env.trustProxy); // reverse-proxy hops to trust for X-Forwarded-* (TRUST_PROXY)
  // Security headers. Allow uploaded images to be embedded by the frontend (other origin).
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(requestContext);
  app.use(metricsMiddleware); // records timing/count for every request
  app.use(cors({ origin: env.corsOrigin, credentials: true }));

  // Prometheus scrape endpoint (outside /api: no JSON parser, CORS or rate limiter).
  app.get('/metrics', metricsHandler);

  // Stripe webhook needs the raw request body for signature verification, so it is
  // registered BEFORE the JSON body parser (which would otherwise consume the body).
  // It sits before the rate limiter too — Stripe retries must not be throttled.
  app.post('/api/payments/webhook', ...stripeWebhookHandler);

  app.use(express.json());
  app.use(cookieParser()); // parses the httpOnly refresh-token cookie
  // Lot V : sondes avant le limiteur — ni comptées, ni bloquées par une panne de son stockage.
  // Liveness (always cheap) and readiness (checks the database).
  app.get('/api/health', (_req, res) =>
    res.json({ status: 'ok', uptime: process.uptime(), timestamp: new Date().toISOString() }),
  );
  app.get(
    '/api/ready',
    asyncHandler(async (_req, res) => {
      try {
        await prisma.$queryRaw`SELECT 1`;
        res.json({ status: 'ready', db: 'up' });
      } catch {
        res.status(503).json({ status: 'unavailable', db: 'down' });
      }
    }),
  );
  app.use('/api', globalLimiter);

  // Serve uploaded images from local disk (self-hosted object storage).
  app.use('/uploads', express.static(env.uploadDir, { immutable: true, maxAge: '1y' }));

  app.use('/api/auth', authLimiter, authRoutes);
  app.use('/api/profiles', profileRoutes);
  app.use('/api/concierges', conciergeRoutes);
  app.use('/api/reservations', reservationRoutes);
  app.use('/api/payments', paymentRoutes);
  app.use('/api/validation', validationRoutes);
  app.use('/api/reviews', reviewRoutes);
  app.use('/api/commissions', commissionRoutes);
  app.use('/api/payouts', payoutRoutes);
  app.use('/api/penalties', penaltyRoutes);
  app.use('/api/disputes', disputeRoutes);
  app.use('/api/commission-settings', settingsRoutes);
  app.use('/api/config', configRoutes);
  app.use('/api/employer-leads', employerLeadRoutes);
  app.use('/api/host-leads', hostLeadRoutes);
  app.use('/api/organizations', organizationRoutes);
  app.use('/api/passes', passRoutes);
  app.use('/api/operator', operatorRoutes);
  app.use('/api/access', accessRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/owner', ownerRoutes);
  app.use('/api/uploads', uploadRoutes);
  app.use('/api/push', pushRoutes);
  app.use('/api/jobs', jobRoutes);
  app.use('/api/compliance', complianceRoutes);
  app.use('/api/reports', reportRoutes);

  app.use((_req, res) => res.status(404).json({ error: 'Route introuvable' }));
  app.use(errorHandler);

  return app;
}

export const app = createApp();
