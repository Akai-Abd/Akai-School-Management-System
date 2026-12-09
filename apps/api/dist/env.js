import './load-env.js';
import { z } from 'zod';
const envSchema = z.object({
    APP_MODE: z.enum(['saas', 'standalone']), NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000), DATABASE_URL: z.string().url(), REDIS_URL: z.string().url(),
    SESSION_SECRET: z.string().min(32), CSRF_SECRET: z.string().min(32), PUBLIC_APP_URL: z.string().url(),
    CORS_ORIGINS: z.string().default('http://localhost:5173'), TRUSTED_PROXY_CIDRS: z.string().default(''),
    SMTP_HOST: z.string().trim().min(1).optional(), SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
    SMTP_SECURE: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
    SMTP_USER: z.string().optional(), SMTP_PASS: z.string().optional(), SMTP_FROM: z.string().trim().min(1).optional(),
}).superRefine((value, ctx) => {
    const configured = Boolean(value.SMTP_HOST || value.SMTP_USER || value.SMTP_PASS || value.SMTP_FROM);
    if (configured && (!value.SMTP_HOST || !value.SMTP_FROM))
        ctx.addIssue({ code: 'custom', message: 'SMTP_HOST and SMTP_FROM are required when email delivery is configured.' });
    if (Boolean(value.SMTP_USER) !== Boolean(value.SMTP_PASS))
        ctx.addIssue({ code: 'custom', message: 'SMTP_USER and SMTP_PASS must be configured together.' });
    if (value.NODE_ENV !== 'development' && (!value.SMTP_HOST || !value.SMTP_FROM))
        ctx.addIssue({ code: 'custom', message: 'SMTP_HOST and SMTP_FROM are required outside development.' });
    if (value.NODE_ENV !== 'development' && new URL(value.PUBLIC_APP_URL).protocol !== 'https:')
        ctx.addIssue({ code: 'custom', message: 'PUBLIC_APP_URL must use HTTPS outside development.' });
});
const parsed = envSchema.safeParse(process.env);
if (!parsed.success)
    throw new Error(`Invalid configuration: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
export const env = parsed.data;
export const corsOrigins = new Set(env.CORS_ORIGINS.split(',').map((x) => x.trim()).filter(Boolean));
