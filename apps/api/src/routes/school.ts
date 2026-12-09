import { Router } from 'express';
import { z } from 'zod';
import { forTenant } from '../db.js';
import { requireAuth, requireRole, requireSchool } from '../authz.js';
import { extractUpcomingEvents, schoolLocalDate } from '../lib/date.js';

export const schoolRouter = Router();
schoolRouter.use(requireAuth, requireSchool);

const schoolSelect = {
  id: true, name: true, slug: true, timezone: true, currency: true,
  board: true, affiliationCode: true, principalName: true,
  contactEmail: true, contactPhone: true, address: true,
  academicYear: true, workingDays: true, invoicePrefix: true, receiptPrefix: true, receiptNote: true,
} as const;

const optionalText = (max: number) =>
  z.union([z.literal(''), z.string().trim().max(max)]).transform((v) => (v === '' ? null : v)).optional();

const settingsPatchSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  timezone: z.string().trim().min(1).max(64).optional(),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).optional(),
  board: optionalText(80),
  affiliationCode: optionalText(80),
  principalName: optionalText(160),
  contactEmail: z.union([z.literal(''), z.string().trim().email().max(254).transform((v) => v.toLowerCase())]).transform((v) => (v === '' ? null : v)).optional(),
  contactPhone: optionalText(40),
  address: optionalText(400),
  academicYear: z.string().trim().regex(/^\d{4}-\d{2,4}$/).max(20).optional(),
  workingDays: z.enum(['Mon-Fri', 'Mon-Sat']).optional(),
  invoicePrefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{2,12}$/).optional(),
  receiptPrefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{2,12}$/).optional(),
  receiptNote: optionalText(240),
}).strict().refine((value) => Object.keys(value).length > 0);

schoolRouter.get('/settings', requireRole('school_admin', 'teacher', 'accountant', 'librarian'), async (req, res, next) => {
  try {
    const schoolId = req.session.activeSchoolId!;
    const data = await forTenant(schoolId, (tx) => tx.school.findUniqueOrThrow({ where: { id: schoolId }, select: schoolSelect }));
    return res.json({ data });
  } catch (e) { return next(e); }
});

schoolRouter.patch('/settings', requireRole('school_admin'), async (req, res, next) => {
  try {
    const input = settingsPatchSchema.safeParse(req.body);
    if (!input.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Check the school profile fields (valid email, 3-letter currency, academic year, and prefixes).', details: input.error.flatten(), requestId: res.locals.requestId });
    if (input.data.timezone) {
      try { new Intl.DateTimeFormat('en', { timeZone: input.data.timezone }); }
      catch { return res.status(400).json({ code: 'INVALID_TIMEZONE', message: 'Enter a valid timezone, such as Asia/Kolkata.', requestId: res.locals.requestId }); }
    }
    const schoolId = req.session.activeSchoolId!;
    const updateData = Object.fromEntries(Object.entries(input.data).filter(([, value]) => value !== undefined));
    const data = await forTenant(schoolId, async (tx) => {
      const school = await tx.school.update({ where: { id: schoolId }, data: updateData, select: schoolSelect });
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
      const [students, present, totalMarked, fees, classes, pendingInvoices, eventRecords] = await Promise.all([
        tx.student.count({ where: { schoolId, status: 'active', archivedAt: null } }),
        tx.studentAttendance.count({ where: { schoolId, date, status: { in: ['present', 'late', 'half_day'] } } }),
        tx.studentAttendance.count({ where: { schoolId, date } }),
        canSeeFinance
          ? tx.$queryRaw<Array<{ total: string }>>`SELECT COALESCE(SUM(amount), 0)::text AS total FROM "Payment" WHERE "schoolId" = ${schoolId}::uuid AND ("receivedAt" AT TIME ZONE ${timezone})::date = ${localDate}::date`
          : Promise.resolve<Array<{ total: string }>>([]),
        tx.schoolClass.count({ where: { schoolId, archivedAt: null } }),
        canSeeFinance
          ? tx.invoice.count({ where: { schoolId, status: { in: ['issued', 'partially_paid'] } } })
          : Promise.resolve<number | null>(null),
        tx.schoolModuleRecord.findMany({
          where: { schoolId, module: { in: ['examinations', 'messages', 'homework'] }, archivedAt: null },
          select: { id: true, module: true, title: true, fields: true },
          orderBy: { updatedAt: 'desc' },
          take: 100,
        }),
      ]);
      return {
        students,
        attendance: { present, totalMarked, percentage: totalMarked ? Math.round((present / totalMarked) * 100) : null },
        feesToday: canSeeFinance ? (fees[0]?.total ?? '0.00') : null,
        classes,
        pendingInvoices,
        upcomingEvents: extractUpcomingEvents(eventRecords, localDate),
      };
    });
    return res.json({ data: stats });
  } catch (e) { return next(e); }
});
