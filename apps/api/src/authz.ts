import type { Request, Response, NextFunction } from 'express';

export type RoleCode = 'super_admin' | 'platform_admin' | 'school_admin' | 'teacher' | 'accountant' | 'librarian' | 'driver' | 'parent' | 'student';
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.session.userId) return res.status(401).json({ code: 'AUTH_REQUIRED', message: 'Sign in to continue.', requestId: res.locals.requestId });
  return next();
}
export function requireSchool(req: Request, res: Response, next: NextFunction) {
  if (!req.session.activeSchoolId) return res.status(403).json({ code: 'SCHOOL_CONTEXT_REQUIRED', message: 'Choose an active school.', requestId: res.locals.requestId });
  return next();
}
export function requireRole(...roles: RoleCode[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.session.role || !roles.includes(req.session.role)) return res.status(403).json({ code: 'PERMISSION_DENIED', message: 'You do not have permission for this action.', requestId: res.locals.requestId });
    return next();
  };
}
export function requireCsrf(req: Request, res: Response, next: NextFunction) {
  const supplied = req.get('X-CSRF-Token');
  const origin = req.get('Origin');
  if (!supplied || supplied !== req.session.csrfToken || origin !== process.env.PUBLIC_APP_URL) return res.status(403).json({ code: 'CSRF_REJECTED', message: 'The request could not be verified.', requestId: res.locals.requestId });
  return next();
}
