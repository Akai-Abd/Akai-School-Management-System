import { Router, type Request } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import argon2 from 'argon2';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { PASSWORD_MIN_LENGTH, passwordSchema } from '@akai/contracts';
import { prisma } from '../db.js';
import { requireAuth, type RoleCode } from '../authz.js';
import { env, getSessionCookieOptions } from '../env.js';
import { createInitialSchool, initialSetupSchema, isInitialSetupRequired } from '../lib/initial-setup.js';
import { sendPasswordResetEmail } from '../lib/password-reset-mail.js';
import { ensurePlatformDefaults } from '../saas/platform-seed.js';
import { recordPlatformAudit } from '../saas/audit.js';

export const sessionRouter = Router();
const loginSchema = z.object({ email: z.string().trim().email().max(254).transform((v) => v.toLowerCase()), password: z.string().min(1).max(256), schoolId: z.string().uuid().optional() });
const resetRequestSchema = z.object({ email: z.string().trim().email().max(254).transform((v) => v.toLowerCase()) });
const resetCompleteSchema = z.object({ token: z.string().length(43), password: passwordSchema });
const superAdminSetupSchema = z.object({
  name: z.string().trim().min(2).max(160),
  email: z.string().trim().email().max(254).transform((v) => v.toLowerCase()),
  password: passwordSchema,
});

const loginLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false });
const setupLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false, message: { code: 'RATE_LIMITED', message: 'Please wait before trying again.' } });
const passwordResetLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 5, standardHeaders: 'draft-7', legacyHeaders: false, message: { code: 'RATE_LIMITED', message: 'Please wait before trying again.' } });
const resetRequestAccepted = { message: 'If an active account uses that email, a password reset link will be sent.' };
const hashResetToken = (token: string) => createHash('sha256').update(token).digest('hex');
// Dummy hash with the same Argon2id parameters so missing-email login requests take constant work.
const DUMMY_PASSWORD_HASH = '$argon2id$v=19$m=19456,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

export async function establishSession(
  req: Request,
  user: { id: string; authVersion: number; platformRole?: RoleCode | null },
  selected?: { schoolId: string; role: RoleCode },
) {
  await new Promise<void>((resolve, reject) => req.session.regenerate((err) => err ? reject(err) : resolve()));
  req.session.userId = user.id;
  req.session.authVersion = user.authVersion;
  req.session.platformRole = user.platformRole ?? null;
  req.session.authenticatedAt = Date.now();
  req.session.lastSeenAt = Date.now();
  if (selected) {
    req.session.activeSchoolId = selected.schoolId;
    req.session.role = selected.role;
  }
  req.session.csrfToken = randomBytes(32).toString('base64url');
  return req.session.csrfToken;
}

sessionRouter.get('/setup', async (_req, res, next) => {
  try {
    const setupRequired = await isInitialSetupRequired();
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ setupRequired });
  } catch (e) { return next(e); }
});

sessionRouter.post('/setup', setupLimiter, async (req, res, next) => {
  try {
    const input = initialSetupSchema.safeParse(req.body);
    if (!input.success) {
      return res.status(400).json({ code: 'VALIDATION_ERROR', message: `Enter valid school details, email, and an ${PASSWORD_MIN_LENGTH}+ character password.`, requestId: res.locals.requestId });
    }
    const { school, user } = await createInitialSchool(input.data);
    const csrfToken = await establishSession(req, user, { schoolId: school.id, role: 'school_admin' });
    res.setHeader('Cache-Control', 'no-store');
    return res.status(201).json({
      user: { id: user.id, name: user.name, email: user.email },
      schools: [{ id: school.id, name: school.name, role: 'school_admin' }],
      activeSchoolId: school.id,
      platformRole: null,
      csrfToken,
      chooseSchool: false,
    });
  } catch (e) { return next(e); }
});

sessionRouter.get('/super-admin-setup', async (_req, res, next) => {
  try {
    const count = await prisma.user.count({ where: { platformRole: 'super_admin' } });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ setupRequired: count === 0 });
  } catch (e) { return next(e); }
});

sessionRouter.post('/super-admin-setup', setupLimiter, async (req, res, next) => {
  try {
    const input = superAdminSetupSchema.safeParse(req.body);
    if (!input.success) {
      return res.status(400).json({ code: 'VALIDATION_ERROR', message: `Enter valid name, email, and an ${PASSWORD_MIN_LENGTH}+ character password.`, requestId: res.locals.requestId });
    }
    const passwordHash = await argon2.hash(input.data.password, { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 });
    await ensurePlatformDefaults();
    const created = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(72617470)`;
      const existing = await tx.user.count({ where: { platformRole: 'super_admin' } });
      if (existing > 0) throw Object.assign(new Error('Super Admin setup is already completed.'), { status: 409, code: 'SETUP_ALREADY_COMPLETED' });
      const user = await tx.user.create({
        data: { name: input.data.name, email: input.data.email, passwordHash, platformRole: 'super_admin' },
        select: { id: true, name: true, email: true, authVersion: true, platformRole: true },
      });
      await recordPlatformAudit(tx, {
        actorId: user.id,
        actorRole: 'super_admin',
        action: 'platform.super_admin_initialized',
        entityType: 'user',
        entityId: user.id,
        ipAddress: req.ip,
      });
      return user;
    }, { maxWait: 5_000, timeout: 15_000 });
    const csrfToken = await establishSession(req, { ...created, platformRole: 'super_admin' });
    res.setHeader('Cache-Control', 'no-store');
    return res.status(201).json({
      user: { id: created.id, name: created.name, email: created.email },
      platformRole: 'super_admin',
      csrfToken,
    });
  } catch (e) { return next(e); }
});

sessionRouter.post('/super-admin-login', loginLimiter, async (req, res, next) => {
  try {
    const input = loginSchema.safeParse(req.body);
    if (!input.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Enter a valid email and password.', requestId: res.locals.requestId });
    const user = await prisma.user.findUnique({ where: { email: input.data.email } });
    const valid = await argon2.verify(user?.passwordHash ?? DUMMY_PASSWORD_HASH, input.data.password).catch(() => false);
    if (!valid || !user || user.status !== 'active') {
      return res.status(401).json({ code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect.', requestId: res.locals.requestId });
    }
    if (user.platformRole !== 'super_admin' && user.platformRole !== 'platform_admin') {
      return res.status(403).json({ code: 'PLATFORM_PERMISSION_DENIED', message: 'This login is restricted to Super Admin SaaS operators.', requestId: res.locals.requestId });
    }
    const csrfToken = await establishSession(req, { id: user.id, authVersion: user.authVersion, platformRole: user.platformRole as RoleCode });
    await recordPlatformAudit(prisma, {
      actorId: user.id,
      actorRole: user.platformRole,
      action: 'platform.admin_signed_in',
      entityType: 'user',
      entityId: user.id,
      ipAddress: req.ip,
    });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      user: { id: user.id, name: user.name, email: user.email },
      platformRole: user.platformRole,
      csrfToken,
    });
  } catch (e) { return next(e); }
});

sessionRouter.get('/csrf', (req, res) => {
  const token = randomBytes(32).toString('base64url');
  req.session.csrfToken = token;
  res.setHeader('Cache-Control', 'no-store');
  return res.json({ csrfToken: token });
});

sessionRouter.post('/password-reset/request', passwordResetLimiter, async (req, res, next) => {
  try {
    const input = resetRequestSchema.safeParse(req.body);
    if (!input.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Enter a valid email address.', requestId: res.locals.requestId });
    const user = await prisma.user.findUnique({ where: { email: input.data.email }, select: { id: true, email: true, status: true } });
    if (user?.status === 'active') {
      const token = randomBytes(32).toString('base64url');
      const tokenHash = hashResetToken(token);
      await prisma.$transaction([
        prisma.passwordResetToken.deleteMany({ where: { userId: user.id } }),
        prisma.passwordResetToken.create({ data: { userId: user.id, tokenHash, expiresAt: new Date(Date.now() + 30 * 60_000) } }),
      ]);
      const resetUrl = new URL('/', env.PUBLIC_APP_URL);
      resetUrl.hash = new URLSearchParams({ resetToken: token }).toString();
      void sendPasswordResetEmail(user.email, resetUrl.toString()).catch(async () => {
        await prisma.passwordResetToken.deleteMany({ where: { tokenHash } }).catch(() => undefined);
        console.error('Password reset email delivery failed.', { requestId: res.locals.requestId });
      });
    }
    res.setHeader('Cache-Control', 'no-store');
    return res.status(202).json(resetRequestAccepted);
  } catch (e) { return next(e); }
});

sessionRouter.post('/password-reset/complete', passwordResetLimiter, async (req, res, next) => {
  try {
    const input = resetCompleteSchema.safeParse(req.body);
    if (!input.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: `Use a valid reset link and a password with at least ${PASSWORD_MIN_LENGTH} characters.`, requestId: res.locals.requestId });
    const tokenHash = hashResetToken(input.data.token);
    const candidate = await prisma.passwordResetToken.findUnique({
      where: { tokenHash },
      select: { id: true, userId: true, expiresAt: true, usedAt: true, user: { select: { status: true } } },
    });
    if (!candidate || candidate.usedAt || candidate.expiresAt <= new Date() || candidate.user.status !== 'active') {
      return res.status(400).json({ code: 'RESET_LINK_INVALID', message: 'This reset link is invalid or has expired. Request a new one.', requestId: res.locals.requestId });
    }
    const passwordHash = await argon2.hash(input.data.password, { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 });
    const changed = await prisma.$transaction(async (tx) => {
      const consumed = await tx.passwordResetToken.updateMany({ where: { id: candidate.id, usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } });
      if (consumed.count !== 1) return false;
      await tx.user.update({ where: { id: candidate.userId }, data: { passwordHash, authVersion: { increment: 1 } } });
      await tx.passwordResetToken.updateMany({ where: { userId: candidate.userId, id: { not: candidate.id }, usedAt: null }, data: { usedAt: new Date() } });
      return true;
    });
    if (!changed) return res.status(400).json({ code: 'RESET_LINK_INVALID', message: 'This reset link is invalid or has expired. Request a new one.', requestId: res.locals.requestId });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ message: 'Your password has been reset. You can sign in now.' });
  } catch (e) { return next(e); }
});

sessionRouter.post('/login', loginLimiter, async (req, res, next) => {
  try {
    const input = loginSchema.safeParse(req.body);
    if (!input.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Enter a valid email and password.', requestId: res.locals.requestId });
    const user = await prisma.user.findUnique({
      where: { email: input.data.email },
      include: {
        memberships: { where: { active: true }, include: { school: true } },
        customerProfile: { select: { id: true, status: true, whatsappNumber: true, companyOrSchoolName: true } },
      },
    });
    const valid = await argon2.verify(user?.passwordHash ?? DUMMY_PASSWORD_HASH, input.data.password).catch(() => false);
    if (!valid || !user || user.status !== 'active') return res.status(401).json({ code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect.', requestId: res.locals.requestId });

    const eligible = user.memberships.filter((m) => m.school.status === 'active');
    const isCustomer = user.platformRole === 'customer' && user.customerProfile?.status === 'active';
    const isPlatformAdmin = user.platformRole === 'super_admin' || user.platformRole === 'platform_admin';

    if (eligible.length === 0 && !isCustomer && !isPlatformAdmin) {
      return res.status(403).json({ code: 'NO_ACTIVE_SCHOOL', message: 'This account has no active school membership or customer profile.', requestId: res.locals.requestId });
    }
    const selected = input.data.schoolId ? eligible.find((m) => m.schoolId === input.data.schoolId) : eligible.length === 1 && !isCustomer ? eligible[0] : undefined;
    if (input.data.schoolId && !selected) return res.status(403).json({ code: 'MEMBERSHIP_REQUIRED', message: 'You do not belong to that school.', requestId: res.locals.requestId });
    const csrfToken = await establishSession(
      req,
      { id: user.id, authVersion: user.authVersion, platformRole: (user.platformRole as RoleCode | null) ?? null },
      selected ? { schoolId: selected.schoolId, role: selected.role as RoleCode } : undefined,
    );
    return res.json({
      user: { id: user.id, name: user.name, email: user.email },
      schools: eligible.map((m) => ({ id: m.schoolId, name: m.school.name, role: m.role })),
      activeSchoolId: selected?.schoolId ?? null,
      platformRole: user.platformRole ?? null,
      customer: user.customerProfile,
      csrfToken,
      chooseSchool: eligible.length > 1 && !selected && !isCustomer,
    });
  } catch (e) { return next(e); }
});

sessionRouter.get('/me', async (req, res, next) => {
  if (!req.session.userId) return res.status(401).json({ code: 'AUTH_REQUIRED', message: 'Sign in to continue.', requestId: res.locals.requestId });
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.session.userId },
      select: {
        id: true,
        name: true,
        email: true,
        status: true,
        authVersion: true,
        platformRole: true,
        customerProfile: { select: { id: true, companyOrSchoolName: true, whatsappNumber: true, status: true } },
        memberships: { where: { active: true }, select: { schoolId: true, role: true, school: { select: { name: true, status: true } } } },
      },
    });
    if (!user || user.status !== 'active' || user.authVersion !== req.session.authVersion) {
      await new Promise<void>((resolve) => req.session.destroy(() => resolve()));
      res.clearCookie('akai.sid', getSessionCookieOptions());
      return res.status(401).json({ code: 'SESSION_REVOKED', message: 'Your session is no longer valid. Sign in again.', requestId: res.locals.requestId });
    }
    req.session.platformRole = (user.platformRole as RoleCode | null) ?? null;
    const schools = user.memberships
      .filter((membership) => membership.school.status === 'active')
      .map((membership) => ({ id: membership.schoolId, name: membership.school.name, role: membership.role }));
    if (!req.session.csrfToken) req.session.csrfToken = randomBytes(32).toString('base64url');
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      user: { id: user.id, name: user.name, email: user.email },
      schools,
      activeSchoolId: req.session.activeSchoolId ?? null,
      role: req.session.role ?? null,
      platformRole: user.platformRole ?? null,
      customer: user.customerProfile ?? null,
      csrfToken: req.session.csrfToken,
    });
  } catch (e) { return next(e); }
});

sessionRouter.post('/switch-school', requireAuth, async (req, res, next) => {
  try {
    const schoolId = z.string().uuid().safeParse(req.body?.schoolId);
    if (!schoolId.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Choose a valid school.', requestId: res.locals.requestId });
    const membership = await prisma.schoolMembership.findFirst({ where: { userId: req.session.userId!, schoolId: schoolId.data, active: true, school: { status: 'active' } } });
    if (!membership) return res.status(403).json({ code: 'MEMBERSHIP_REQUIRED', message: 'You do not belong to that school.', requestId: res.locals.requestId });
    req.session.activeSchoolId = membership.schoolId;
    req.session.role = membership.role as RoleCode;
    req.session.csrfToken = randomBytes(32).toString('base64url');
    return res.json({ activeSchoolId: membership.schoolId, role: membership.role, csrfToken: req.session.csrfToken });
  } catch (e) { return next(e); }
});

sessionRouter.post('/logout', requireAuth, async (req, res) => {
  await new Promise<void>((resolve) => req.session.destroy(() => resolve()));
  res.clearCookie('akai.sid', getSessionCookieOptions());
  return res.status(204).end();
});
