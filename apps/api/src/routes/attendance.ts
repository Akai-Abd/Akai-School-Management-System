import { Router } from 'express';
import { attendanceBatchSchema } from '@akai/contracts';
import { forTenant } from '../db.js';
import { requireAuth, requireRole, requireSchool } from '../authz.js';

export const attendanceRouter = Router();
attendanceRouter.use(requireAuth, requireSchool);

attendanceRouter.post('/bulk', requireRole('school_admin', 'teacher'), async (req, res, next) => {
  try {
    const parsed = attendanceBatchSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Check the attendance entries.', details: parsed.error.flatten(), requestId: res.locals.requestId });
    const schoolId = req.session.activeSchoolId!;
    const markedById = req.session.userId!;
    const data = await forTenant(schoolId, async (tx) => {
      const section = await tx.section.findFirst({ where: { id: parsed.data.sectionId, schoolId, archivedAt: null }, select: { id: true } });
      if (!section) throw Object.assign(new Error('Section not found.'), { status: 404, code: 'SECTION_NOT_FOUND' });
      const ids = parsed.data.entries.map((x) => x.studentId);
      const students = await tx.student.findMany({ where: { id: { in: ids }, schoolId, sectionId: section.id, status: 'active' }, select: { id: true } });
      if (students.length !== ids.length) throw Object.assign(new Error('One or more students do not belong to this section.'), { status: 422, code: 'STUDENT_SECTION_MISMATCH' });

      const payload = JSON.stringify(parsed.data.entries.map((entry) => ({
        studentId: entry.studentId,
        status: entry.status,
        note: entry.note ?? null,
      })));
      const rows = await tx.$queryRaw<Array<{ id: string; schoolId: string; studentId: string; sectionId: string; date: Date; status: string; note: string | null; markedById: string; createdAt: Date; updatedAt: Date }>>`
        INSERT INTO "StudentAttendance" (id, "schoolId", "studentId", "sectionId", date, status, note, "markedById", "createdAt", "updatedAt")
        SELECT gen_random_uuid(), ${schoolId}::uuid, x."studentId", ${section.id}::uuid, ${parsed.data.date}::date, x.status::"AttendanceStatus", x.note, ${markedById}::uuid, now(), now()
        FROM jsonb_to_recordset(${payload}::jsonb) AS x("studentId" uuid, status text, note text)
        ON CONFLICT ("schoolId", "studentId", date)
        DO UPDATE SET status = EXCLUDED.status, note = EXCLUDED.note, "markedById" = EXCLUDED."markedById", "updatedAt" = now()
        RETURNING *
      `;
      await tx.auditLog.create({ data: { schoolId, actorId: markedById, action: 'attendance.bulk_saved', entityType: 'section', entityId: section.id, metadata: { date: parsed.data.date, count: rows.length } } });
      return rows;
    });
    return res.json({ data, count: data.length });
  } catch (e) { return next(e); }
});
