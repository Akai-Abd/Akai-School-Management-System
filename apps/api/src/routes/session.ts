import { Router, type Request } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import argon2 from 'argon2';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { prisma } from '../db.js';
import { requireAuth, type RoleCode } from '../authz.js';
import { env } from '../env.js';
import { createInitialSchool, initialSetupSchema, isInitialSetupRequired } from '../lib/initial-setup.js';
import { sendPasswordResetEmail } from '../lib/password-reset-mail.js';

export const sessionRouter = Router();
const loginSchema = z.object({ email: z.string().trim().email().max(254).transform((v) => v.toLowerCase()), password: z.string().min(1).max(256), schoolId: z.string().uuid().optional() });
const resetRequestSchema = z.object({ email: z.string().trim().email().max(254).transform((v) => v.toLowerCase()) });
const resetCompleteSchema = z.object({ token: z.string().length(43), password: z.string().min(14).max(128) });
const loginLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false });
const setupLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false, message: { code: 'RATE_LIMITED', message: 'Please wait before trying again.' } });
const passwordResetLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 5, standardHeaders: 'draft-7', legacyHeaders: false, message: { code: 'RATE_LIMITED', message: 'Please wait before trying again.' } });
const resetRequestAccepted = { message: 'If an active account uses that email, a password reset link will be sent.' };
const hashResetToken = (token: string) => createHash('sha256').update(token).digest('hex');
// Dummy hash with the same Argon2id parameters so missing-email login requests take constant work.
const DUMMY_PASSWORD_HASH = '$argon2id$v=19$m=19456,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

async function establishSession(req: Request, user: { id: string; authVersion: number }, selected?: { schoolId: string; role: RoleCode }) {
  await new Promise<void>((resolve, reject) => req.session.regenerate((err) => err ? reject(err) : resolve()));
  req.session.userId = user.id;
  req.session.authVersion = user.authVersion;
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
      return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Enter valid school details, email, and a 14+ character password.', requestId: res.locals.requestId });
    }
    const { school, user } = await createInitialSchool(input.data);
    const csrfToken = await establishSession(req, user, { schoolId: school.id, role: 'school_admin' });
    res.setHeader('Cache-Control', 'no-store');
    return res.status(201).json({
      user: { id: user.id, name: user.name, email: user.email },
      schools: [{ id: school.id, name: school.name, role: 'school_admin' }],
      activeSchoolId: school.id,
      csrfToken,
      chooseSchool: false,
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
    if (!input.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Use a valid reset link and a password with at least 14 characters.', requestId: res.locals.requestId });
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
    const user = await prisma.user.findUnique({ where: { email: input.data.email }, include: { memberships: { where: { active: true }, include: { school: true } } } });
    const valid = await argon2.verify(user?.passwordHash ?? DUMMY_PASSWORD_HASH, input.data.password).catch(() => false);
    if (!valid || !user || user.status !== 'active') return res.status(401).json({ code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect.', requestId: res.locals.requestId });
    const eligible = user.memberships.filter((m) => m.school.status === 'active');
    if (eligible.length === 0) return res.status(403).json({ code: 'NO_ACTIVE_SCHOOL', message: 'This account has no active school membership.', requestId: res.locals.requestId });
    const selected = input.data.schoolId ? eligible.find((m) => m.schoolId === input.data.schoolId) : eligible.length === 1 ? eligible[0] : undefined;
    if (input.data.schoolId && !selected) return res.status(403).json({ code: 'MEMBERSHIP_REQUIRED', message: 'You do not belong to that school.', requestId: res.locals.requestId });
    const csrfToken = await establishSession(req, user, selected);
    return res.json({ user: { id: user.id, name: user.name, email: user.email }, schools: eligible.map((m) => ({ id: m.schoolId, name: m.school.name, role: m.role })), activeSchoolId: selected?.schoolId ?? null, csrfToken, chooseSchool: !selected });
  } catch (e) { return next(e); }
});

sessionRouter.get('/me', requireAuth, async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.session.userId! }, select: { id: true, name: true, email: true, memberships: { where: { active: true }, select: { schoolId: true, role: true, school: { select: { name: true, status: true } } } } } });
    if (!user) return res.status(401).json({ code: 'SESSION_REVOKED', message: 'Sign in again.', requestId: res.locals.requestId });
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
    req.session.role = membership.role;
    req.session.csrfToken = randomBytes(32).toString('base64url');
    return res.json({ activeSchoolId: membership.schoolId, role: membership.role, csrfToken: req.session.csrfToken });
  } catch (e) { return next(e); }
});

sessionRouter.post('/logout', requireAuth, async (req, res) => {
  await new Promise<void>((resolve) => req.session.destroy(() => resolve()));
  res.clearCookie('akai.sid', { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' });
  return res.status(204).end();
});
