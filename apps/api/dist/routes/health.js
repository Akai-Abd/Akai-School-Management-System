import { Router } from 'express';
import { prisma } from '../db.js';
export function createHealthRouter(redisReady) {
    const healthRouter = Router();
    healthRouter.get('/healthz', (_req, res) => res.json({ status: 'ok' }));
    healthRouter.get('/readyz', async (_req, res, next) => {
        try {
            if (!redisReady())
                return res.status(503).json({ status: 'not_ready' });
            await prisma.$queryRaw `SELECT 1`;
            return res.json({ status: 'ready' });
        }
        catch (e) {
            return next(e);
        }
    });
    return healthRouter;
}
