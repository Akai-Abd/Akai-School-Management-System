import { prisma } from './db.js';
export async function requireAuth(req, res, next) {
    if (!req.session.userId)
        return res.status(401).json({ code: 'AUTH_REQUIRED', message: 'Sign in to continue.', requestId: res.locals.requestId });
    try {
        const user = await prisma.user.findUnique({ where: { id: req.session.userId }, select: { status: true, authVersion: true } });
        if (!user || user.status !== 'active' || user.authVersion !== req.session.authVersion) {
            await new Promise((resolve) => req.session.destroy(() => resolve()));
            res.clearCookie('akai.sid', { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' });
            return res.status(401).json({ code: 'SESSION_REVOKED', message: 'Your session is no longer valid. Sign in again.', requestId: res.locals.requestId });
        }
        return next();
    }
    catch (error) {
        return next(error);
    }
}
export function requireSchool(req, res, next) {
    if (!req.session.activeSchoolId)
        return res.status(403).json({ code: 'SCHOOL_CONTEXT_REQUIRED', message: 'Choose an active school.', requestId: res.locals.requestId });
    return next();
}
export function requireRole(...roles) {
    return (req, res, next) => {
        if (!req.session.role || !roles.includes(req.session.role))
            return res.status(403).json({ code: 'PERMISSION_DENIED', message: 'You do not have permission for this action.', requestId: res.locals.requestId });
        return next();
    };
}
export function requireCsrf(req, res, next) {
    const supplied = req.get('X-CSRF-Token');
    const origin = req.get('Origin');
    if (!supplied || supplied !== req.session.csrfToken || origin !== process.env.PUBLIC_APP_URL)
        return res.status(403).json({ code: 'CSRF_REJECTED', message: 'The request could not be verified.', requestId: res.locals.requestId });
    return next();
}
