import { env } from './env.js';
import { prisma } from './db.js';
import { createApp } from './app.js';

const { app, redis, logger } = createApp();
const server = app.listen(env.PORT, () => logger.info({ port: env.PORT, mode: env.APP_MODE }, 'Akai API listening'));

async function shutdown(signal: string) {
  logger.info({ signal }, 'Shutting down');
  server.close(async () => {
    await Promise.allSettled([redis.quit(), prisma.$disconnect()]);
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
