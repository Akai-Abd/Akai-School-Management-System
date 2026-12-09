import { env } from './env.js';
import { prisma } from './db.js';
import { createApp } from './app.js';
import { runExpiryAndRetryPass } from './saas/scheduler.js';

const { app, redis, logger } = createApp();
const server = app.listen(env.PORT, () => logger.info({ port: env.PORT, mode: env.APP_MODE }, 'Akai API listening'));

// Periodic background pass for expiry reminders, expirations, and WhatsApp retries.
const schedulerTimer = setInterval(() => {
  void runExpiryAndRetryPass().catch((err) => logger.error({ err }, 'SaaS scheduler pass failed'));
}, 5 * 60_000);
schedulerTimer.unref();

async function shutdown(signal: string) {
  logger.info({ signal }, 'Shutting down');
  clearInterval(schedulerTimer);
  server.close(async () => {
    await Promise.allSettled([redis.quit(), prisma.$disconnect()]);
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
