import { Router } from 'express';
import { z } from 'zod';
import { forTenant } from '../db.js';
import { requireAuth, requireRole, requireSchool, type RoleCode } from '../authz.js';

export const workspacesRouter = Router();
workspacesRouter.use(requireAuth, requireSchool);

const workspaceModule = z.enum(['staff', 'timetable', 'examinations', 'homework', 'accounting', 'library', 'transport', 'hostel', 'messages', 'website', 'settings']);
const fieldValue = z.union([z.string().trim().max(4000), z.number().finite(), z.boolean()]);
const recordInput = z.object({ title: z.string().trim().min(1).max(160), fields: z.record(fieldValue).default({}) });

const moduleReadRoles: Record<z.infer<typeof workspaceModule>, RoleCode[]> = {
  staff: ['school_admin'],
  settings: ['school_admin'],
  accounting: ['school_admin', 'accountant'],
  timetable: ['school_admin', 'teacher', 'accountant', 'librarian'],
  examinations: ['school_admin', 'teacher', 'accountant', 'librarian'],
  homework: ['school_admin', 'teacher', 'accountant', 'librarian'],
  library: ['school_admin', 'teacher', 'accountant', 'librarian'],
  transport: ['school_admin', 'teacher', 'accountant', 'librarian'],
  hostel: ['school_admin', 'teacher', 'accountant', 'librarian'],
  messages: ['school_admin', 'teacher', 'accountant', 'librarian'],
  website: ['school_admin', 'teacher', 'accountant', 'librarian'],
};

workspacesRouter.get('/:module', async (req, res, next) => {
  try {
    const parsedModule = workspaceModule.safeParse(req.params.module);
    if (!parsedModule.success) return res.status(404).json({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.', requestId: res.locals.requestId });
    if (!req.session.role || !moduleReadRoles[parsedModule.data].includes(req.session.role)) {
      return res.status(403).json({ code: 'PERMISSION_DENIED', message: 'You do not have permission for this workspace.', requestId: res.locals.requestId });
    }
    const schoolId = req.session.activeSchoolId!;
    const data = await forTenant(schoolId, (tx) => tx.schoolModuleRecord.findMany({ where: { schoolId, module: parsedModule.data, archivedAt: null }, orderBy: { updatedAt: 'desc' }, take: 200 }));
    return res.json({ data });
  } catch (error) { return next(error); }
});

workspacesRouter.post('/:module', requireRole('school_admin'), async (req, res, next) => {
  try {
    const parsedModule = workspaceModule.safeParse(req.params.module);
    const input = recordInput.safeParse(req.body);
    if (!parsedModule.success) return res.status(404).json({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.', requestId: res.locals.requestId });
    if (!input.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Enter a title and valid field values.', details: input.error.flatten(), requestId: res.locals.requestId });
    const schoolId = req.session.activeSchoolId!;
    const data = await forTenant(schoolId, async (tx) => {
      const record = await tx.schoolModuleRecord.create({ data: { schoolId, module: parsedModule.data, title: input.data.title, fields: input.data.fields, createdById: req.session.userId! } });
      await tx.auditLog.create({ data: { schoolId, actorId: req.session.userId!, action: 'workspace.record_created', entityType: 'school_module_record', entityId: record.id, metadata: { module: record.module, title: record.title } } });
      return record;
    });
    return res.status(201).json({ data });
  } catch (error) { return next(error); }
});

workspacesRouter.patch('/:module/:id', requireRole('school_admin'), async (req, res, next) => {
  try {
    const parsedModule = workspaceModule.safeParse(req.params.module);
    const recordId = z.string().uuid().safeParse(req.params.id);
    const input = recordInput.safeParse(req.body);
    if (!parsedModule.success) return res.status(404).json({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.', requestId: res.locals.requestId });
    if (!recordId.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Choose a valid record.', requestId: res.locals.requestId });
    if (!input.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Enter a title and valid field values.', details: input.error.flatten(), requestId: res.locals.requestId });
    const schoolId = req.session.activeSchoolId!;
    const data = await forTenant(schoolId, async (tx) => {
      const record = await tx.schoolModuleRecord.updateMany({ where: { id: recordId.data, schoolId, module: parsedModule.data, archivedAt: null }, data: { title: input.data.title, fields: input.data.fields } });
      if (!record.count) throw Object.assign(new Error('Record not found.'), { status: 404, code: 'RECORD_NOT_FOUND' });
      const updated = await tx.schoolModuleRecord.findFirstOrThrow({ where: { id: recordId.data, schoolId, module: parsedModule.data } });
      await tx.auditLog.create({ data: { schoolId, actorId: req.session.userId!, action: 'workspace.record_updated', entityType: 'school_module_record', entityId: updated.id, metadata: { module: updated.module, title: updated.title } } });
      return updated;
    });
    return res.json({ data });
  } catch (error) { return next(error); }
});

workspacesRouter.delete('/:module/:id', requireRole('school_admin'), async (req, res, next) => {
  try {
    const parsedModule = workspaceModule.safeParse(req.params.module);
    const recordId = z.string().uuid().safeParse(req.params.id);
    if (!parsedModule.success) return res.status(404).json({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.', requestId: res.locals.requestId });
    if (!recordId.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Choose a valid record.', requestId: res.locals.requestId });
    const schoolId = req.session.activeSchoolId!;
    await forTenant(schoolId, async (tx) => {
      const record = await tx.schoolModuleRecord.findFirst({ where: { id: recordId.data, schoolId, module: parsedModule.data, archivedAt: null } });
      if (!record) throw Object.assign(new Error('Record not found.'), { status: 404, code: 'RECORD_NOT_FOUND' });
      await tx.schoolModuleRecord.update({ where: { id: record.id }, data: { archivedAt: new Date() } });
      await tx.auditLog.create({ data: { schoolId, actorId: req.session.userId!, action: 'workspace.record_archived', entityType: 'school_module_record', entityId: record.id, metadata: { module: record.module, title: record.title } } });
    });
    return res.status(204).end();
  } catch (error) { return next(error); }
});
