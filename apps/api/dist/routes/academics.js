import { Router } from 'express';
import { z } from 'zod';
import { forTenant } from '../db.js';
import { requireAuth, requireSchool } from '../authz.js';
export const academicsRouter = Router();
academicsRouter.use(requireAuth, requireSchool);
academicsRouter.post('/classes', async (req, res, next) => {
    try {
        if (req.session.role !== 'school_admin')
            return res.status(403).json({ code: 'PERMISSION_DENIED', message: 'Only school administrators can configure classes.', requestId: res.locals.requestId });
        const input = z.object({ name: z.string().trim().min(1).max(80), sections: z.array(z.string().trim().min(1).max(40)).min(1).max(30) }).safeParse(req.body);
        if (!input.success)
            return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Enter a class name and at least one section.', details: input.error.flatten(), requestId: res.locals.requestId });
        if (new Set(input.data.sections).size !== input.data.sections.length)
            return res.status(400).json({ code: 'DUPLICATE_SECTION', message: 'Section names must be unique within a class.', requestId: res.locals.requestId });
        const schoolId = req.session.activeSchoolId;
        const data = await forTenant(schoolId, async (tx) => {
            const sortOrder = await tx.schoolClass.count({ where: { schoolId, archivedAt: null } });
            const schoolClass = await tx.schoolClass.create({ data: { schoolId, name: input.data.name, sortOrder, sections: { create: input.data.sections.map((name) => ({ schoolId, name })) } }, include: { sections: true } });
            await tx.auditLog.create({ data: { schoolId, actorId: req.session.userId, action: 'academics.class_created', entityType: 'school_class', entityId: schoolClass.id, metadata: { name: schoolClass.name, sections: input.data.sections } } });
            return schoolClass;
        });
        return res.status(201).json({ data });
    }
    catch (e) {
        return next(e);
    }
});
academicsRouter.get('/classes', async (req, res, next) => {
    try {
        const data = await forTenant(req.session.activeSchoolId, (tx) => tx.schoolClass.findMany({ where: { schoolId: req.session.activeSchoolId, archivedAt: null }, include: { sections: { where: { archivedAt: null }, orderBy: { name: 'asc' } } }, orderBy: { sortOrder: 'asc' } }));
        return res.json({ data });
    }
    catch (e) {
        return next(e);
    }
});
academicsRouter.get('/sections/:sectionId/roster', async (req, res, next) => {
    try {
        const date = typeof req.query.date === 'string' ? req.query.date : new Date().toISOString().slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date))
            return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Use a valid date.', requestId: res.locals.requestId });
        const data = await forTenant(req.session.activeSchoolId, async (tx) => {
            const section = await tx.section.findFirst({ where: { id: req.params.sectionId, schoolId: req.session.activeSchoolId, archivedAt: null }, select: { id: true } });
            if (!section)
                throw Object.assign(new Error('Section not found.'), { status: 404, code: 'SECTION_NOT_FOUND' });
            const students = await tx.student.findMany({ where: { schoolId: req.session.activeSchoolId, sectionId: section.id, status: 'active', archivedAt: null }, orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }], select: { id: true, admissionNumber: true, firstName: true, lastName: true } });
            const attendance = await tx.studentAttendance.findMany({ where: { schoolId: req.session.activeSchoolId, sectionId: section.id, date: new Date(`${date}T00:00:00.000Z`) } });
            const byStudent = new Map(attendance.map((row) => [row.studentId, row.status]));
            return students.map((student) => ({ ...student, status: byStudent.get(student.id) ?? 'present' }));
        });
        return res.json({ data });
    }
    catch (e) {
        return next(e);
    }
});
