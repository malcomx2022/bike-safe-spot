import { app } from './app.js';
import { env } from './env.js';
import { prisma } from './prisma.js';
import { initAvailabilityBus, closeAvailabilityBus } from './events.js';
import { startPayoutScheduler, startReminderScheduler } from './scheduler.js';

const server = app.listen(env.port, () => {
  // eslint-disable-next-line no-console
  console.log(`API server listening on http://localhost:${env.port}`);
  startPayoutScheduler();
  startReminderScheduler();
  // Connect the availability SSE bus to Redis when REDIS_URL is set (multi-instance).
  initAvailabilityBus().catch((err) => {
    // eslint-disable-next-line no-console
    console.error('[redis] availability bus init failed', err);
  });
});

// Graceful shutdown: stop accepting connections, close the DB, then exit.
let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  // eslint-disable-next-line no-console
  console.log(`Received ${signal}, shutting down gracefully…`);
  server.close(async () => {
    await closeAvailabilityBus().catch(() => undefined);
    await prisma.$disconnect().catch(() => undefined);
    process.exit(0);
  });
  // Force-exit if connections don't drain in time.
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
