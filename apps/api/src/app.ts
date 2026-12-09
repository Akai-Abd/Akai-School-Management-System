import express from 'express';
import session from 'express-session';
import { Redis } from 'ioredis';
import { RedisStore } from 'connect-redis';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import pino from 'pino';
import { pinoHttp } from 'pino-http';
import { Prisma } from '@prisma/client';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { env, corsOrigins, getSessionCookieOptions } from './env.js';
import { parseTrustProxy } from './lib/http.js';
import { createHealthRouter } from './routes/health.js';
import { sessionRouter } from './routes/session.js';
import { studentsRouter } from './routes/students.js';
import { attendanceRouter } from './routes/attendance.js';
import { schoolRouter } from './routes/school.js';
import { feesRouter } from './routes/fees.js';
import { academicsRouter } from './routes/academics.js';
import { workspacesRouter } from './routes/workspaces.js';
import { saasPublicRouter } from './routes/saas-public.js';
import { saasLicensesRouter } from './routes/saas-licenses.js';
import { saasCustomerRouter } from './routes/saas-customer.js';
import { saasSuperAdminRouter } from './routes/saas-super-admin.js';
import { runExpiryAndRetryPass } from './saas/scheduler.js';
import './types.js';

function tokensMatch(supplied: string | undefined, expected: string | undefined): boolean {
  if (!supplied || !expected) return false;
  const suppliedBuf = Buffer.from(supplied);
  const expectedBuf = Buffer.from(expected);
  return suppliedBuf.length === expectedBuf.length && timingSafeEqual(suppliedBuf, expectedBuf);
}

export function createApp(redisClient?: Redis) {
  const logger = pino({
    level: env.NODE_ENV === 'development' ? 'debug' : 'info',
    redact: {
      paths: ['req.headers.cookie', 'req.headers.authorization', 'req.body.password', 'req.body.accessToken', 'req.body.webhookSecret', 'res.headers["set-cookie"]'],
      censor: '[REDACTED]',
    },
  });
  const redis = redisClient ?? new Redis(env.REDIS_URL, { maxRetriesPerRequest: null, enableReadyCheck: true });
  if (!redisClient) redis.on('error', (error) => logger.error({ err: error }, 'Redis client error'));

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', parseTrustProxy(env.TRUSTED_PROXY_CIDRS));
  app.use((req, res, next) => {
    const requestId = req.get('X-Request-Id')?.slice(0, 80) || randomUUID();
    res.locals.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);
    next();
  });
  app.use(pinoHttp({ logger, genReqId: (_req, res) => String(res.getHeader('X-Request-Id')) }));
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        fontSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        objectSrc: ["'none'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        frameAncestors: ["'none'"],
      },
    },
    hsts: env.NODE_ENV === 'production' ? { maxAge: 31_536_000, includeSubDomains: true } : false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    crossOriginOpenerPolicy: { policy: 'same-origin' },
    xContentTypeOptions: true,
  }));
  app.use((_req, res, next) => { res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()'); next(); });
  app.use(cors({ credentials: true, origin(origin, cb) { if (!origin || corsOrigins.has(origin)) return cb(null, true); return cb(new Error('Origin is not allowed')); } }));

  const apiRouter = express.Router();
  apiRouter.use(createHealthRouter(() => redis.status === 'ready'));
  apiRouter.use(rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: 'draft-7', legacyHeaders: false }));
  // Preserve raw Buffer for Meta WhatsApp HMAC webhook verification before JSON parsing.
  apiRouter.use('/public/webhooks/whatsapp', express.raw({ type: 'application/json', limit: '1mb' }));
  apiRouter.use(express.json({ limit: '1mb', strict: true }));
  apiRouter.use(session({
    name: 'akai.sid',
    store: new RedisStore({ client: redis, prefix: 'akai:sess:' }),
    secret: env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: { ...getSessionCookieOptions(), maxAge: 12 * 60 * 60 * 1000 },
  }));
  apiRouter.use((req, res, next) => {
    if (!req.session.userId) return next();
    const now = Date.now();
    if ((req.session.lastSeenAt && now - req.session.lastSeenAt > 30 * 60_000) || (req.session.authenticatedAt && now - req.session.authenticatedAt > 12 * 60 * 60_000)) {
      return req.session.destroy(() => {
        res.clearCookie('akai.sid', getSessionCookieOptions());
        res.status(401).json({ code: 'SESSION_EXPIRED', message: 'Your session expired. Sign in again.', requestId: res.locals.requestId });
      });
    }
    req.session.lastSeenAt = now;
    return next();
  });
  apiRouter.use((req, res, next) => {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
    // External machine-to-machine endpoints verify cryptographic signatures or Bearer secrets instead of browser CSRF cookies.
    if (req.path === '/public/webhooks/whatsapp' || req.path === '/internal/cron/run' || req.path.startsWith('/licenses/')) return next();
    const origin = req.get('Origin');
    const token = req.get('X-CSRF-Token');
    if (!origin || !corsOrigins.has(origin) || !tokensMatch(token, req.session.csrfToken)) {
      return res.status(403).json({ code: 'CSRF_REJECTED', message: 'The request could not be verified.', requestId: res.locals.requestId });
    }
    return next();
  });
  apiRouter.post('/internal/cron/run', rateLimit({ windowMs: 15 * 60_000, limit: 60, standardHeaders: 'draft-7', legacyHeaders: false }), async (req, res, next) => {
    try {
      if (!env.CRON_SECRET) {
        return res.status(503).json({ code: 'CRON_NOT_CONFIGURED', message: 'Cron endpoint is not configured.', requestId: res.locals.requestId });
      }
      const auth = req.get('Authorization') || '';
      const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
      if (!tokensMatch(token, env.CRON_SECRET)) {
        return res.status(401).json({ code: 'CRON_UNAUTHORIZED', message: 'Invalid cron authorization.', requestId: res.locals.requestId });
      }
      const summary = await runExpiryAndRetryPass();
      return res.json({ ok: true, ...summary });
    } catch (e) { return next(e); }
  });
  apiRouter.use('/auth', sessionRouter);
  apiRouter.use('/public', saasPublicRouter);
  apiRouter.use('/licenses', saasLicensesRouter);
  apiRouter.use('/customer', saasCustomerRouter);
  apiRouter.use('/super-admin', saasSuperAdminRouter);
  apiRouter.use('/students', studentsRouter);
  apiRouter.use('/attendance', attendanceRouter);
  apiRouter.use('/school', schoolRouter);
  apiRouter.use('/fees', feesRouter);
  apiRouter.use('/academics', academicsRouter);
  apiRouter.use('/workspaces', workspacesRouter);
  apiRouter.use((_req, res) => res.status(404).json({ code: 'NOT_FOUND', message: 'Route not found.', requestId: res.locals.requestId }));
  app.use('/api/v1', apiRouter);

  const webDist = resolve(import.meta.dirname, '../../web/dist');
  const webIndex = resolve(webDist, 'index.html');
  app.use(express.static(webDist, { index: false, maxAge: env.NODE_ENV === 'production' ? '1h' : 0 }));
  app.get('*', (_req, res, next) => {
    if (!existsSync(webIndex)) return res.status(404).type('text/plain').send('Web build not found.');
    return res.sendFile(webIndex, (error) => { if (error) next(error); });
  });

  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err instanceof Prisma.PrismaClientKnownRequestError) {
      if (err.code === 'P2002') {
        return res.status(409).json({ code: 'CONFLICT', message: 'A record with those details already exists.', requestId: res.locals.requestId });
      }
      if (err.code === 'P2025') {
        return res.status(404).json({ code: 'NOT_FOUND', message: 'The requested record was not found.', requestId: res.locals.requestId });
      }
    }
    const error = err instanceof Error ? err : new Error('Unexpected error');
    const status = Number((err as { status?: number })?.status) || 500;
    const code = String((err as { code?: string })?.code || (status === 500 ? 'INTERNAL_ERROR' : 'REQUEST_REJECTED'));
    if (status >= 500) logger.error({ err: error, requestId: res.locals.requestId }, 'Request failed');
    return res.status(status).json({ code, message: status === 500 ? 'An unexpected error occurred.' : error.message, requestId: res.locals.requestId });
  });

  return { app, redis, logger };
}
