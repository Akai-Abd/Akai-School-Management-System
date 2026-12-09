import { Router } from 'express';
import { randomBytes } from 'node:crypto';
import argon2 from 'argon2';
import { z } from 'zod';
import { prisma } from '../db.js';
import { requireAuth } from '../authz.js';
export const sessionRouter = Router();
const loginSchema = z.object({ email: z.string().trim().email().max(254).transform((v) => v.toLowerCase()), password: z.string().min(1).max(256), schoolId: z.string().uuid().optional() });
sessionRouter.get('/csrf', (req, res) => {
    const token = randomBytes(32).toString('base64url');
    req.session.csrfToken = token;
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ csrfToken: token });
});
sessionRouter.post('/login', async (req, res, next) => {
    try {
        const input = loginSchema.safeParse(req.body);
        if (!input.success)
            return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Enter a valid email and password.', requestId: res.locals.requestId });
        const user = await prisma.user.findUnique({ where: { email: input.data.email }, include: { memberships: { where: { active: true }, include: { school: true } } } });
        const valid = user ? await argon2.verify(user.passwordHash, input.data.password).catch(() => false) : false;
        if (!valid || !user || user.status !== 'active')
            return res.status(401).json({ code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect.', requestId: res.locals.requestId });
        const eligible = user.memberships.filter((m) => m.school.status === 'active');
        if (eligible.length === 0)
            return res.status(403).json({ code: 'NO_ACTIVE_SCHOOL', message: 'This account has no active school membership.', requestId: res.locals.requestId });
        const selected = input.data.schoolId ? eligible.find((m) => m.schoolId === input.data.schoolId) : eligible.length === 1 ? eligible[0] : undefined;
        if (input.data.schoolId && !selected)
            return res.status(403).json({ code: 'MEMBERSHIP_REQUIRED', message: 'You do not belong to that school.', requestId: res.locals.requestId });
        await new Promise((resolve, reject) => req.session.regenerate((err) => err ? reject(err) : resolve()));
        req.session.userId = user.id;
        req.session.authenticatedAt = Date.now();
        req.session.lastSeenAt = Date.now();
        if (selected) {
            req.session.activeSchoolId = selected.schoolId;
            req.session.role = selected.role;
        }
        req.session.csrfToken = randomBytes(32).toString('base64url');
        return res.json({ user: { id: user.id, name: user.name, email: user.email }, schools: eligible.map((m) => ({ id: m.schoolId, name: m.school.name, role: m.role })), activeSchoolId: selected?.schoolId ?? null, csrfToken: req.session.csrfToken, chooseSchool: !selected });
    }
    catch (e) {
        return next(e);
    }
});
sessionRouter.get('/me', requireAuth, async (req, res, next) => {
    try {
        const user = await prisma.user.findUnique({ where: { id: req.session.userId }, select: { id: true, name: true, email: true, memberships: { where: { active: true }, select: { schoolId: true, role: true, school: { select: { name: true, status: true } } } } } });
        if (!user)
            return res.status(401).json({ code: 'SESSION_REVOKED', message: 'Sign in again.', requestId: res.locals.requestId });
        const schools = user.memberships
            .filter((membership) => membership.school.status === 'active')
            .map((membership) => ({ id: membership.schoolId, name: membership.school.name, role: membership.role }));
        return res.json({
            user: { id: user.id, name: user.name, email: user.email },
            schools,
            activeSchoolId: req.session.activeSchoolId ?? null,
            role: req.session.role ?? null,
        });
    }
    catch (e) {
        return next(e);
    }
});
sessionRouter.post('/switch-school', requireAuth, async (req, res, next) => {
    try {
        const schoolId = z.string().uuid().safeParse(req.body?.schoolId);
        if (!schoolId.success)
            return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Choose a valid school.', requestId: res.locals.requestId });
        const membership = await prisma.schoolMembership.findFirst({ where: { userId: req.session.userId, schoolId: schoolId.data, active: true, school: { status: 'active' } } });
        if (!membership)
            return res.status(403).json({ code: 'MEMBERSHIP_REQUIRED', message: 'You do not belong to that school.', requestId: res.locals.requestId });
        req.session.activeSchoolId = membership.schoolId;
        req.session.role = membership.role;
        req.session.csrfToken = randomBytes(32).toString('base64url');
        return res.json({ activeSchoolId: membership.schoolId, csrfToken: req.session.csrfToken });
    }
    catch (e) {
        return next(e);
    }
});
sessionRouter.post('/logout', requireAuth, async (req, res) => {
    await new Promise((resolve) => req.session.destroy(() => resolve()));
    res.clearCookie('akai.sid', { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' });
    return res.status(204).end();
});
