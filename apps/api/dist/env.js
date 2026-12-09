import './load-env.js';
import { z } from 'zod';
const envSchema = z.object({
    APP_MODE: z.enum(['saas', 'standalone']), NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000), DATABASE_URL: z.string().url(), REDIS_URL: z.string().url(),
    SESSION_SECRET: z.string().min(32), CSRF_SECRET: z.string().min(32), PUBLIC_APP_URL: z.string().url(),
    CORS_ORIGINS: z.string().default('http://localhost:5173'), TRUSTED_PROXY_CIDRS: z.string().default(''),
});
const parsed = envSchema.safeParse(process.env);
if (!parsed.success)
    throw new Error(`Invalid configuration: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
export const env = parsed.data;
export const corsOrigins = new Set(env.CORS_ORIGINS.split(',').map((x) => x.trim()).filter(Boolean));
