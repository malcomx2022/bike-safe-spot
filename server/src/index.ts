import { env } from './env.js';
import { logger } from './logger.js';
import { prisma } from './prisma.js';
import { startTracing, stopTracing } from './tracing.js';
import { initAvailabilityBus, closeAvailabilityBus } from './events.js';
import { closeRateLimitStore } from './middleware/rateLimit.js';
import { closeStreamTicketStore } from './auth/streamTickets.js';
import {
  startPayoutScheduler,
  startPendingExpiryScheduler,
  startReminderScheduler,
  startRetentionScheduler,
} from './scheduler.js';

// Start OpenTelemetry before importing the app, so HTTP/Express are instrumented as
// they load (a no-op unless OTEL_EXPORTER_OTLP_ENDPOINT is set). Then import the app.
await startTracing();
const { app } = await import('./app.js');

const server = app.listen(env.port, () => {
  logger.info('server.listening', { port: env.port });
  startPayoutScheduler();
  startReminderScheduler();
  startPendingExpiryScheduler();
  startRetentionScheduler();
  // Connect the availability SSE bus to Redis when REDIS_URL is set (multi-instance).
  initAvailabilityBus().catch((err) => logger.error('redis.init_failed', { error: String(err) }));
});

// Graceful shutdown: stop accepting connections, close the DB, then exit.
let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info('server.shutdown', { signal });
  server.close(async () => {
    await closeAvailabilityBus().catch(() => undefined);
    await closeRateLimitStore().catch(() => undefined);
    await closeStreamTicketStore().catch(() => undefined);
    await stopTracing().catch(() => undefined);
    await prisma.$disconnect().catch(() => undefined);
    process.exit(0);
  });
  // Force-exit if connections don't drain in time.
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
