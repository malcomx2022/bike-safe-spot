import { env } from './env.js';
import { logger } from './logger.js';
import { prisma } from './prisma.js';
import { startTracing, stopTracing } from './tracing.js';
import { initAvailabilityBus, closeAvailabilityBus, closeStreams } from './events.js';
import { closeRateLimitStore } from './middleware/rateLimit.js';
import { closeStreamTicketStore } from './auth/streamTickets.js';
import {
  startPayoutScheduler,
  startPendingExpiryScheduler,
  startReminderScheduler,
  startRetentionScheduler,
  stopSchedulers,
} from './scheduler.js';

// Start OpenTelemetry before importing the app, so HTTP/Express are instrumented as
// they load (a no-op unless OTEL_EXPORTER_OTLP_ENDPOINT is set). Then import the app.
await startTracing();
const { app } = await import('./app.js');

const server = app.listen(env.port, () => {
  logger.info('server.listening', { port: env.port });
  // Lot R : en multi-instances, RUN_SCHEDULERS=false sur toutes les instances sauf une.
  if (env.runSchedulers) {
    startPayoutScheduler();
    startReminderScheduler();
    startPendingExpiryScheduler();
    startRetentionScheduler();
  } else {
    logger.info('schedulers.disabled', { detail: 'RUN_SCHEDULERS=false : tâches périodiques laissées à une autre instance' });
  }
  // Connect the availability SSE bus to Redis when REDIS_URL is set (multi-instance).
  initAvailabilityBus().catch((err) => logger.error('redis.init_failed', { error: String(err) }));
});

// Graceful shutdown (lot E) : plus de nouvelles connexions ni de nouveaux passages planifiés,
// les flux SSE fermés (sinon `server.close` ne se termine jamais), les requêtes et passages en
// cours terminés, puis fermeture des connexions (Redis, traces, base).
const SHUTDOWN_TIMEOUT_MS = 10_000;
let shuttingDown = false;
function shutdown(signal: string, exitCode = 0): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info('server.shutdown', { signal });
  // Force-exit if connections or jobs don't drain in time.
  setTimeout(() => {
    logger.error('server.shutdown_timeout', { timeout_ms: SHUTDOWN_TIMEOUT_MS });
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS).unref();

  const closed = new Promise<void>((resolve) => server.close(() => resolve()));
  const streams = closeStreams();
  server.closeIdleConnections();
  void (async () => {
    await Promise.all([closed, stopSchedulers()]);
    await closeAvailabilityBus().catch(() => undefined);
    await closeRateLimitStore().catch(() => undefined);
    await closeStreamTicketStore().catch(() => undefined);
    await stopTracing().catch(() => undefined);
    await prisma.$disconnect().catch(() => undefined);
    logger.info('server.stopped', { signal, sse_streams_closed: streams });
    process.exit(exitCode);
  })();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// Une erreur non rattrapée laisse le processus dans un état inconnu : on la journalise et on
// s'arrête proprement (code 1) ; le superviseur (PM2, systemd) relance.
process.on('unhandledRejection', (reason) => {
  logger.error('process.unhandled_rejection', { error: reason instanceof Error ? reason.stack ?? reason.message : String(reason) });
  shutdown('unhandledRejection', 1);
});
process.on('uncaughtException', (err) => {
  logger.error('process.uncaught_exception', { error: err.stack ?? err.message });
  shutdown('uncaughtException', 1);
});
