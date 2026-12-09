import express from 'express';
import session from 'express-session';
import { Redis } from 'ioredis';
import { RedisStore } from 'connect-redis';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import pino from 'pino';
import { pinoHttp } from 'pino-http';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { env, corsOrigins } from './env.js';
import { prisma } from './db.js';
import { createHealthRouter } from './routes/health.js';
import { sessionRouter } from './routes/session.js';
import { studentsRouter } from './routes/students.js';
import { attendanceRouter } from './routes/attendance.js';
import { schoolRouter } from './routes/school.js';
import { feesRouter } from './routes/fees.js';
import { academicsRouter } from './routes/academics.js';
import { workspacesRouter } from './routes/workspaces.js';
import './types.js';

const logger = pino({ level: env.NODE_ENV === 'development' ? 'debug' : 'info', redact: { paths: ['req.headers.cookie', 'req.headers.authorization', 'req.body.password', 'res.headers["set-cookie"]'], censor: '[REDACTED]' } });
const app = express();
const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null, enableReadyCheck: true });
redis.on('error', (error) => logger.error({ err: error }, 'Redis client error'));
app.disable('x-powered-by');
app.set('trust proxy', env.TRUSTED_PROXY_CIDRS ? env.TRUSTED_PROXY_CIDRS.split(',').map((x) => x.trim()) : false);
app.use((req, res, next) => { const requestId = req.get('X-Request-Id')?.slice(0, 80) || randomUUID(); res.locals.requestId = requestId; res.setHeader('X-Request-Id', requestId); next(); });
app.use(pinoHttp({ logger, genReqId: (_req, res) => String(res.getHeader('X-Request-Id')) }));
app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], baseUri: ["'self'"], fontSrc: ["'self'"], imgSrc: ["'self'", 'data:'], objectSrc: ["'none'"], scriptSrc: ["'self'"], styleSrc: ["'self'"], frameAncestors: ["'none'"] } }, hsts: env.NODE_ENV === 'production' ? { maxAge: 31_536_000, includeSubDomains: true } : false, referrerPolicy: { policy: 'strict-origin-when-cross-origin' }, crossOriginOpenerPolicy: { policy: 'same-origin' }, xContentTypeOptions: true }));
app.use((_req, res, next) => { res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()'); next(); });
app.use(cors({ credentials: true, origin(origin, cb) { if (!origin || corsOrigins.has(origin)) return cb(null, true); return cb(new Error('Origin is not allowed')); } }));
app.use(express.json({ limit: '1mb', strict: true }));
app.use(session({ name: 'akai.sid', store: new RedisStore({ client: redis, prefix: 'akai:sess:' }), secret: env.SESSION_SECRET, resave: false, saveUninitialized: false, rolling: true, cookie: { httpOnly: true, secure: env.NODE_ENV === 'production', sameSite: 'lax', maxAge: 12 * 60 * 60 * 1000 } }));
app.use((req, res, next) => {
  if (!req.session.userId) return next();
  const now = Date.now();
  if ((req.session.lastSeenAt && now - req.session.lastSeenAt > 30 * 60_000) || (req.session.authenticatedAt && now - req.session.authenticatedAt > 12 * 60 * 60_000)) {
    return req.session.destroy(() => { res.clearCookie('akai.sid', { httpOnly: true, sameSite: 'lax', secure: env.NODE_ENV === 'production' }); res.status(401).json({ code: 'SESSION_EXPIRED', message: 'Your session expired. Sign in again.', requestId: res.locals.requestId }); });
  }
  req.session.lastSeenAt = now;
  return next();
});
app.use((req, res, next) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  const origin = req.get('Origin'); const token = req.get('X-CSRF-Token');
  if (!origin || !corsOrigins.has(origin) || !token || !req.session.csrfToken || token !== req.session.csrfToken) return res.status(403).json({ code: 'CSRF_REJECTED', message: 'The request could not be verified.', requestId: res.locals.requestId });
  return next();
});
app.use('/api/v1', rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: 'draft-7', legacyHeaders: false }));
app.use('/api/v1', createHealthRouter(() => redis.status === 'ready'));
app.use('/api/v1/auth', sessionRouter);
app.use('/api/v1/students', studentsRouter);
app.use('/api/v1/attendance', attendanceRouter);
app.use('/api/v1/school', schoolRouter);
app.use('/api/v1/fees', feesRouter);
app.use('/api/v1/academics', academicsRouter);
app.use('/api/v1/workspaces', workspacesRouter);
app.use('/api/v1', (_req, res) => res.status(404).json({ code: 'NOT_FOUND', message: 'Route not found.', requestId: res.locals.requestId }));
const webDist = resolve(process.cwd(), 'apps/web/dist');
app.use(express.static(webDist, { index: false, maxAge: env.NODE_ENV === 'production' ? '1h' : 0 }));
app.get('*', (_req, res, next) => res.sendFile(resolve(webDist, 'index.html'), (error) => { if (error) next(error); }));
app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const error = err instanceof Error ? err : new Error('Unexpected error');
  const status = Number((err as { status?: number })?.status) || 500;
  const code = String((err as { code?: string })?.code || (status === 500 ? 'INTERNAL_ERROR' : 'REQUEST_REJECTED'));
  if (status >= 500) logger.error({ err: error, requestId: res.locals.requestId }, 'Request failed');
  return res.status(status).json({ code, message: status === 500 ? 'An unexpected error occurred.' : error.message, requestId: res.locals.requestId });
});

const server = app.listen(env.PORT, () => logger.info({ port: env.PORT, mode: env.APP_MODE }, 'Akai API listening'));
async function shutdown(signal: string) {
  logger.info({ signal }, 'Shutting down');
  server.close(async () => { await Promise.allSettled([redis.quit(), prisma.$disconnect()]); process.exit(0); });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
