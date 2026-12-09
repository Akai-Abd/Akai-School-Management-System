import { Router } from 'express';
import { z } from 'zod';
import { forTenant } from '../db.js';
import { requireAuth, requireRole, requireSchool } from '../authz.js';
import { schoolLocalDate } from '../lib/date.js';

export const schoolRouter = Router();
schoolRouter.use(requireAuth, requireSchool);

schoolRouter.get('/settings', requireRole('school_admin', 'teacher', 'accountant', 'librarian'), async (req, res, next) => {
  try {
    const schoolId = req.session.activeSchoolId!;
    const data = await forTenant(schoolId, (tx) => tx.school.findUniqueOrThrow({ where: { id: schoolId }, select: { id: true, name: true, slug: true, timezone: true, currency: true } }));
    return res.json({ data });
  } catch (e) { return next(e); }
});

schoolRouter.patch('/settings', requireRole('school_admin'), async (req, res, next) => {
  try {
    const input = z.object({ name: z.string().trim().min(1).max(160).optional(), timezone: z.string().trim().min(1).max(64).optional(), currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).optional() }).strict().refine((value) => Object.keys(value).length > 0).safeParse(req.body);
    if (!input.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Enter a school name, timezone, or three-letter currency code.', details: input.error.flatten(), requestId: res.locals.requestId });
    if (input.data.timezone) {
      try { new Intl.DateTimeFormat('en', { timeZone: input.data.timezone }); }
      catch { return res.status(400).json({ code: 'INVALID_TIMEZONE', message: 'Enter a valid timezone, such as Asia/Kolkata.', requestId: res.locals.requestId }); }
    }
    const schoolId = req.session.activeSchoolId!;
    const updateData = { ...(input.data.name !== undefined ? { name: input.data.name } : {}), ...(input.data.timezone !== undefined ? { timezone: input.data.timezone } : {}), ...(input.data.currency !== undefined ? { currency: input.data.currency } : {}) };
    const data = await forTenant(schoolId, async (tx) => {
      const school = await tx.school.update({ where: { id: schoolId }, data: updateData, select: { id: true, name: true, slug: true, timezone: true, currency: true } });
      await tx.auditLog.create({ data: { schoolId, actorId: req.session.userId!, action: 'school.settings_updated', entityType: 'school', entityId: schoolId, metadata: updateData } });
      return school;
    });
    return res.json({ data });
  } catch (e) { return next(e); }
});

schoolRouter.get('/dashboard', requireRole('school_admin', 'teacher', 'accountant', 'librarian'), async (req, res, next) => {
  try {
    const schoolId = req.session.activeSchoolId!;
    const canSeeFinance = req.session.role === 'school_admin' || req.session.role === 'accountant';
    const stats = await forTenant(schoolId, async (tx) => {
      const school = await tx.school.findUnique({ where: { id: schoolId }, select: { timezone: true } });
      const timezone = school?.timezone || 'Asia/Kolkata';
      const localDate = schoolLocalDate(timezone);
      const date = new Date(`${localDate}T00:00:00.000Z`);
      const [students, present, totalMarked, fees, classes] = await Promise.all([
        tx.student.count({ where: { schoolId, status: 'active', archivedAt: null } }),
        tx.studentAttendance.count({ where: { schoolId, date, status: { in: ['present', 'late', 'half_day'] } } }),
        tx.studentAttendance.count({ where: { schoolId, date } }),
        canSeeFinance
          ? tx.$queryRaw<Array<{ total: string }>>`SELECT COALESCE(SUM(amount), 0)::text AS total FROM "Payment" WHERE "schoolId" = ${schoolId}::uuid AND ("receivedAt" AT TIME ZONE ${timezone})::date = ${localDate}::date`
          : Promise.resolve<Array<{ total: string }>>([]),
        tx.schoolClass.count({ where: { schoolId, archivedAt: null } }),
      ]);
      return {
        students,
        attendance: { present, totalMarked, percentage: totalMarked ? Math.round((present / totalMarked) * 100) : null },
        feesToday: canSeeFinance ? (fees[0]?.total ?? '0.00') : null,
        classes,
      };
    });
    return res.json({ data: stats });
  } catch (e) { return next(e); }
});
