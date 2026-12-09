import { Router } from 'express';
import { z } from 'zod';
import { forTenant } from '../db.js';
import { requireAuth, requireRole, requireSchool } from '../authz.js';
import { schoolLocalDate } from '../lib/date.js';

export const academicsRouter = Router();
academicsRouter.use(requireAuth, requireSchool);

academicsRouter.post('/classes', requireRole('school_admin'), async (req, res, next) => {
  try {
    const input = z.object({ name: z.string().trim().min(1).max(80), sections: z.array(z.string().trim().min(1).max(40)).min(1).max(30) }).safeParse(req.body);
    if (!input.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Enter a class name and at least one section.', details: input.error.flatten(), requestId: res.locals.requestId });
    if (new Set(input.data.sections).size !== input.data.sections.length) return res.status(400).json({ code: 'DUPLICATE_SECTION', message: 'Section names must be unique within a class.', requestId: res.locals.requestId });
    const schoolId = req.session.activeSchoolId!;
    const data = await forTenant(schoolId, async (tx) => {
      const sortOrder = await tx.schoolClass.count({ where: { schoolId, archivedAt: null } });
      const schoolClass = await tx.schoolClass.create({ data: { schoolId, name: input.data.name, sortOrder, sections: { create: input.data.sections.map((name) => ({ schoolId, name })) } }, include: { sections: true } });
      await tx.auditLog.create({ data: { schoolId, actorId: req.session.userId!, action: 'academics.class_created', entityType: 'school_class', entityId: schoolClass.id, metadata: { name: schoolClass.name, sections: input.data.sections } } });
      return schoolClass;
    });
    return res.status(201).json({ data });
  } catch (e) { return next(e); }
});

academicsRouter.get('/classes', requireRole('school_admin', 'teacher', 'accountant', 'librarian'), async (req, res, next) => {
  try {
    const data = await forTenant(req.session.activeSchoolId!, (tx) => tx.schoolClass.findMany({ where: { schoolId: req.session.activeSchoolId!, archivedAt: null }, include: { sections: { where: { archivedAt: null }, orderBy: { name: 'asc' } } }, orderBy: { sortOrder: 'asc' } }));
    return res.json({ data });
  } catch (e) { return next(e); }
});

academicsRouter.get('/sections/:sectionId/roster', requireRole('school_admin', 'teacher'), async (req, res, next) => {
  try {
    const sectionId = z.string().uuid().safeParse(req.params.sectionId);
    if (!sectionId.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Choose a valid section.', requestId: res.locals.requestId });
    const parsedDate = req.query.date === undefined ? { success: true as const, data: undefined } : z.string().date().safeParse(req.query.date);
    if (!parsedDate.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Use a valid date.', requestId: res.locals.requestId });

    const schoolId = req.session.activeSchoolId!;
    const data = await forTenant(schoolId, async (tx) => {
      const section = await tx.section.findFirst({ where: { id: sectionId.data, schoolId, archivedAt: null }, select: { id: true } });
      if (!section) throw Object.assign(new Error('Section not found.'), { status: 404, code: 'SECTION_NOT_FOUND' });
      let date = parsedDate.data;
      if (!date) {
        const school = await tx.school.findUnique({ where: { id: schoolId }, select: { timezone: true } });
        date = schoolLocalDate(school?.timezone);
      }
      const students = await tx.student.findMany({ where: { schoolId, sectionId: section.id, status: 'active', archivedAt: null }, orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }], select: { id: true, admissionNumber: true, firstName: true, lastName: true } });
      const attendance = await tx.studentAttendance.findMany({ where: { schoolId, sectionId: section.id, date: new Date(`${date}T00:00:00.000Z`) } });
      const byStudent = new Map(attendance.map((row) => [row.studentId, row.status]));
      return students.map((student) => ({ ...student, status: byStudent.get(student.id) ?? 'present' }));
    });
    return res.json({ data });
  } catch (e) { return next(e); }
});
