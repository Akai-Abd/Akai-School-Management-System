import { Router } from 'express';
import { studentCreateSchema } from '@akai/contracts';
import { forTenant } from '../db.js';
import { requireAuth, requireRole, requireSchool } from '../authz.js';

export const studentsRouter = Router();
studentsRouter.use(requireAuth, requireSchool);

studentsRouter.get('/', requireRole('school_admin', 'teacher', 'accountant', 'librarian'), async (req, res, next) => {
  try {
    const q = String(req.query.q ?? '').trim().slice(0, 100);
    const pageSize = Math.min(100, Math.max(1, Math.trunc(Number(req.query.pageSize)) || 25));
    const page = Math.min(10_000, Math.max(1, Math.trunc(Number(req.query.page)) || 1));
    const result = await forTenant(req.session.activeSchoolId!, async (tx) => {
      const where = { schoolId: req.session.activeSchoolId!, status: 'active' as const, archivedAt: null, ...(q ? { OR: [{ firstName: { contains: q, mode: 'insensitive' as const } }, { lastName: { contains: q, mode: 'insensitive' as const } }, { admissionNumber: { contains: q, mode: 'insensitive' as const } }] } : {}) };
      const [rows, total] = await Promise.all([tx.student.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * pageSize, take: pageSize, include: { section: { include: { class: true } } } }), tx.student.count({ where })]);
      return { rows, total };
    });
    return res.json({ data: result.rows, page, pageSize, total: result.total });
  } catch (e) { return next(e); }
});

studentsRouter.post('/', requireRole('school_admin'), async (req, res, next) => {
  try {
    const input = studentCreateSchema.safeParse(req.body);
    if (!input.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Check the student details.', details: input.error.flatten(), requestId: res.locals.requestId });
    const schoolId = req.session.activeSchoolId!;
    const row = await forTenant(schoolId, async (tx) => {
      const section = await tx.section.findFirst({ where: { id: input.data.sectionId, classId: input.data.classId, schoolId, archivedAt: null, class: { archivedAt: null } } });
      if (!section) throw Object.assign(new Error('The selected class and section do not match.'), { status: 422, code: 'SECTION_NOT_FOUND' });
      const { dateOfBirth, ...studentInput } = input.data;
      const student = await tx.student.create({ data: { ...studentInput, schoolId, ...(dateOfBirth ? { dateOfBirth: new Date(`${dateOfBirth}T00:00:00.000Z`) } : {}), sectionId: section.id } });
      await tx.auditLog.create({ data: { schoolId, actorId: req.session.userId!, action: 'student.created', entityType: 'student', entityId: student.id, metadata: { admissionNumber: student.admissionNumber } } });
      return student;
    });
    return res.status(201).json({ data: row });
  } catch (e) { return next(e); }
});
