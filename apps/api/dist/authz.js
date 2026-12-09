export function requireAuth(req, res, next) {
    if (!req.session.userId)
        return res.status(401).json({ code: 'AUTH_REQUIRED', message: 'Sign in to continue.', requestId: res.locals.requestId });
    return next();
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
