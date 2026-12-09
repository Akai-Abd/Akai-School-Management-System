import type { Request, Response, NextFunction } from 'express';
import { prisma } from './db.js';

export type RoleCode = 'super_admin' | 'platform_admin' | 'school_admin' | 'teacher' | 'accountant' | 'librarian' | 'driver' | 'parent' | 'student';

/** Verify that the session user still exists, is active, and has not rotated credentials. */
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.session.userId) return res.status(401).json({ code: 'AUTH_REQUIRED', message: 'Sign in to continue.', requestId: res.locals.requestId });
  try {
    const user = await prisma.user.findUnique({ where: { id: req.session.userId }, select: { status: true, authVersion: true } });
    if (!user || user.status !== 'active' || user.authVersion !== req.session.authVersion) {
      await new Promise<void>((resolve) => req.session.destroy(() => resolve()));
      res.clearCookie('akai.sid', { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' });
      return res.status(401).json({ code: 'SESSION_REVOKED', message: 'Your session is no longer valid. Sign in again.', requestId: res.locals.requestId });
    }
    return next();
  } catch (error) { return next(error); }
}

/** Verify the active school and membership are still active on every tenant request and sync role changes. */
export async function requireSchool(req: Request, res: Response, next: NextFunction) {
  const schoolId = req.session.activeSchoolId;
  const userId = req.session.userId;
  if (!schoolId || !userId) return res.status(403).json({ code: 'SCHOOL_CONTEXT_REQUIRED', message: 'Choose an active school.', requestId: res.locals.requestId });
  try {
    const memberships = await prisma.schoolMembership.findMany({
      where: { userId, schoolId, active: true, school: { status: 'active' } },
      select: { role: true },
    });
    if (memberships.length === 0) {
      delete req.session.activeSchoolId;
      delete req.session.role;
      return res.status(403).json({ code: 'MEMBERSHIP_REQUIRED', message: 'Your school membership is no longer active.', requestId: res.locals.requestId });
    }
    if (!req.session.role || !memberships.some((item) => item.role === req.session.role)) {
      req.session.role = memberships[0]!.role;
    }
    return next();
  } catch (error) { return next(error); }
}

export function requireRole(...roles: RoleCode[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.session.role || !roles.includes(req.session.role)) return res.status(403).json({ code: 'PERMISSION_DENIED', message: 'You do not have permission for this action.', requestId: res.locals.requestId });
    return next();
  };
}
