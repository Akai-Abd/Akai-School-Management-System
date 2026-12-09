import { Router } from 'express';
import { attendanceBatchSchema } from '@akai/contracts';
import { forTenant } from '../db.js';
import { requireAuth, requireRole, requireSchool } from '../authz.js';
export const attendanceRouter = Router();
attendanceRouter.use(requireAuth, requireSchool);
attendanceRouter.post('/bulk', requireRole('school_admin', 'teacher'), async (req, res, next) => {
    try {
        const parsed = attendanceBatchSchema.safeParse(req.body);
        if (!parsed.success)
            return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Check the attendance entries.', details: parsed.error.flatten(), requestId: res.locals.requestId });
        const schoolId = req.session.activeSchoolId;
        const data = await forTenant(schoolId, async (tx) => {
            const section = await tx.section.findFirst({ where: { id: parsed.data.sectionId, schoolId, archivedAt: null }, select: { id: true } });
            if (!section)
                throw Object.assign(new Error('Section not found.'), { status: 404, code: 'SECTION_NOT_FOUND' });
            const ids = parsed.data.entries.map((x) => x.studentId);
            const students = await tx.student.findMany({ where: { id: { in: ids }, schoolId, sectionId: section.id, status: 'active' }, select: { id: true } });
            if (students.length !== ids.length)
                throw Object.assign(new Error('One or more students do not belong to this section.'), { status: 422, code: 'STUDENT_SECTION_MISMATCH' });
            const rows = await Promise.all(parsed.data.entries.map((entry) => tx.studentAttendance.upsert({ where: { schoolId_studentId_date: { schoolId, studentId: entry.studentId, date: new Date(`${parsed.data.date}T00:00:00.000Z`) } }, create: { schoolId, studentId: entry.studentId, sectionId: section.id, date: new Date(`${parsed.data.date}T00:00:00.000Z`), status: entry.status, note: entry.note ?? null, markedById: req.session.userId }, update: { status: entry.status, note: entry.note ?? null, markedById: req.session.userId } })));
            await tx.auditLog.create({ data: { schoolId, actorId: req.session.userId, action: 'attendance.bulk_saved', entityType: 'section', entityId: section.id, metadata: { date: parsed.data.date, count: rows.length } } });
            return rows;
        });
        return res.json({ data, count: data.length });
    }
    catch (e) {
        return next(e);
    }
});
