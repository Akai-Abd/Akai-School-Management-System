import './load-env.js';
import { z } from 'zod';

const envSchema = z.object({
  APP_MODE: z.enum(['saas', 'standalone']),
  NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  SESSION_SECRET: z.string().min(32),
  PUBLIC_APP_URL: z.string().url().optional(),
  PUBLIC_ADMIN_URL: z.string().url().optional(),
  CORS_ORIGINS: z.string().default(''),
  COOKIE_SAMESITE: z.enum(['lax', 'none']).default('lax'),
  COOKIE_DOMAIN: z.string().trim().transform((v) => (v === '' ? undefined : v)).optional(),
  TRUSTED_PROXY_CIDRS: z.string().default(''),
  SMTP_HOST: z.string().trim().min(1).optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_SECURE: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM: z.string().trim().min(1).optional(),
  WHATSAPP_PROVIDER: z.enum(['sandbox', 'meta']).default('sandbox'),
  WHATSAPP_ENCRYPTION_KEY: z.string().min(32).optional(),
  CRON_SECRET: z.string().trim().transform((v) => (v === '' ? undefined : v)).refine((v) => !v || v.length >= 32, 'CRON_SECRET must be at least 32 characters.').optional(),
  LICENSE_SIGNING_PRIVATE_KEY_PEM: z.string().optional(),
  LICENSE_ACTIVE_KID: z.string().trim().min(1).max(24).default('k1'),
  LICENSE_PUBLIC_KEYS_JSON: z.string().optional(),
}).superRefine((value, ctx) => {
  const configured = Boolean(value.SMTP_HOST || value.SMTP_USER || value.SMTP_PASS || value.SMTP_FROM);
  if (configured && (!value.SMTP_HOST || !value.SMTP_FROM)) ctx.addIssue({ code: 'custom', message: 'SMTP_HOST and SMTP_FROM are required when email delivery is configured.' });
  if (Boolean(value.SMTP_USER) !== Boolean(value.SMTP_PASS)) ctx.addIssue({ code: 'custom', message: 'SMTP_USER and SMTP_PASS must be configured together.' });
  if (value.NODE_ENV !== 'development' && (!value.SMTP_HOST || !value.SMTP_FROM)) ctx.addIssue({ code: 'custom', message: 'SMTP_HOST and SMTP_FROM are required outside development.' });
  if (value.NODE_ENV !== 'development' && value.PUBLIC_APP_URL && new URL(value.PUBLIC_APP_URL).protocol !== 'https:') ctx.addIssue({ code: 'custom', message: 'PUBLIC_APP_URL must use HTTPS outside development.' });
  if (value.NODE_ENV !== 'development' && value.PUBLIC_ADMIN_URL && new URL(value.PUBLIC_ADMIN_URL).protocol !== 'https:') ctx.addIssue({ code: 'custom', message: 'PUBLIC_ADMIN_URL must use HTTPS outside development.' });
  if ((value.NODE_ENV === 'production' || value.NODE_ENV === 'staging') && !value.LICENSE_SIGNING_PRIVATE_KEY_PEM) {
    ctx.addIssue({ code: 'custom', message: 'LICENSE_SIGNING_PRIVATE_KEY_PEM is required in staging/production.' });
  }
  if ((value.NODE_ENV === 'production' || value.NODE_ENV === 'staging') && value.WHATSAPP_PROVIDER === 'meta' && !value.WHATSAPP_ENCRYPTION_KEY) {
    ctx.addIssue({ code: 'custom', message: 'WHATSAPP_ENCRYPTION_KEY is required when WHATSAPP_PROVIDER=meta in staging/production.' });
  }
  if (value.NODE_ENV === 'development' && value.COOKIE_SAMESITE === 'none') {
    ctx.addIssue({ code: 'custom', message: 'COOKIE_SAMESITE=none requires HTTPS (staging or production).' });
  }
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) throw new Error(`Invalid configuration: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
const publicAppUrl = parsed.data.PUBLIC_APP_URL || process.env.RENDER_EXTERNAL_URL;
if (!publicAppUrl) throw new Error('Invalid configuration: PUBLIC_APP_URL is required outside Render.');
if (parsed.data.NODE_ENV !== 'development' && new URL(publicAppUrl).protocol !== 'https:') throw new Error('Invalid configuration: PUBLIC_APP_URL must use HTTPS outside development.');

export const env = { ...parsed.data, PUBLIC_APP_URL: publicAppUrl };
const configuredOrigins = (parsed.data.CORS_ORIGINS || publicAppUrl).split(',').map((x) => x.trim()).filter(Boolean);
if (parsed.data.PUBLIC_ADMIN_URL) configuredOrigins.push(parsed.data.PUBLIC_ADMIN_URL);
export const corsOrigins = new Set(configuredOrigins);

export function getSessionCookieOptions(nodeEnv = env.NODE_ENV, sameSite = env.COOKIE_SAMESITE, domain = env.COOKIE_DOMAIN) {
  const isSecure = nodeEnv === 'production' || nodeEnv === 'staging';
  return {
    httpOnly: true as const,
    secure: isSecure,
    sameSite: (isSecure ? sameSite : 'lax') as 'lax' | 'none',
    ...(domain ? { domain } : {}),
  };
}
