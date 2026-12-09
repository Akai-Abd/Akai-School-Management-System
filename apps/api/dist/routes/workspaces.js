import { Router } from 'express';
import { z } from 'zod';
import { forTenant } from '../db.js';
import { requireAuth, requireSchool } from '../authz.js';
export const workspacesRouter = Router();
workspacesRouter.use(requireAuth, requireSchool);
const workspaceModule = z.enum(['staff', 'timetable', 'examinations', 'homework', 'accounting', 'library', 'transport', 'hostel', 'messages', 'website', 'settings']);
const fieldValue = z.union([z.string().trim().max(4000), z.number().finite(), z.boolean()]);
const recordInput = z.object({ title: z.string().trim().min(1).max(160), fields: z.record(fieldValue).default({}) });
workspacesRouter.get('/:module', async (req, res, next) => {
    try {
        const parsedModule = workspaceModule.safeParse(req.params.module);
        if (!parsedModule.success)
            return res.status(404).json({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.', requestId: res.locals.requestId });
        const schoolId = req.session.activeSchoolId;
        const data = await forTenant(schoolId, (tx) => tx.schoolModuleRecord.findMany({ where: { schoolId, module: parsedModule.data, archivedAt: null }, orderBy: { updatedAt: 'desc' }, take: 200 }));
        return res.json({ data });
    }
    catch (error) {
        return next(error);
    }
});
workspacesRouter.post('/:module', async (req, res, next) => {
    try {
        if (req.session.role !== 'school_admin')
            return res.status(403).json({ code: 'PERMISSION_DENIED', message: 'Only school administrators can manage workspace records.', requestId: res.locals.requestId });
        const parsedModule = workspaceModule.safeParse(req.params.module);
        const input = recordInput.safeParse(req.body);
        if (!parsedModule.success)
            return res.status(404).json({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.', requestId: res.locals.requestId });
        if (!input.success)
            return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Enter a title and valid field values.', details: input.error.flatten(), requestId: res.locals.requestId });
        const schoolId = req.session.activeSchoolId;
        const data = await forTenant(schoolId, async (tx) => {
            const record = await tx.schoolModuleRecord.create({ data: { schoolId, module: parsedModule.data, title: input.data.title, fields: input.data.fields, createdById: req.session.userId } });
            await tx.auditLog.create({ data: { schoolId, actorId: req.session.userId, action: 'workspace.record_created', entityType: 'school_module_record', entityId: record.id, metadata: { module: record.module, title: record.title } } });
            return record;
        });
        return res.status(201).json({ data });
    }
    catch (error) {
        return next(error);
    }
});
workspacesRouter.patch('/:module/:id', async (req, res, next) => {
    try {
        if (req.session.role !== 'school_admin')
            return res.status(403).json({ code: 'PERMISSION_DENIED', message: 'Only school administrators can manage workspace records.', requestId: res.locals.requestId });
        const parsedModule = workspaceModule.safeParse(req.params.module);
        const input = recordInput.safeParse(req.body);
        if (!parsedModule.success)
            return res.status(404).json({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.', requestId: res.locals.requestId });
        if (!input.success)
            return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Enter a title and valid field values.', details: input.error.flatten(), requestId: res.locals.requestId });
        const schoolId = req.session.activeSchoolId;
        const data = await forTenant(schoolId, async (tx) => {
            const record = await tx.schoolModuleRecord.updateMany({ where: { id: req.params.id, schoolId, module: parsedModule.data, archivedAt: null }, data: { title: input.data.title, fields: input.data.fields } });
            if (!record.count)
                throw Object.assign(new Error('Record not found.'), { status: 404, code: 'RECORD_NOT_FOUND' });
            const updated = await tx.schoolModuleRecord.findFirstOrThrow({ where: { id: req.params.id, schoolId, module: parsedModule.data } });
            await tx.auditLog.create({ data: { schoolId, actorId: req.session.userId, action: 'workspace.record_updated', entityType: 'school_module_record', entityId: updated.id, metadata: { module: updated.module, title: updated.title } } });
            return updated;
        });
        return res.json({ data });
    }
    catch (error) {
        return next(error);
    }
});
workspacesRouter.delete('/:module/:id', async (req, res, next) => {
    try {
        if (req.session.role !== 'school_admin')
            return res.status(403).json({ code: 'PERMISSION_DENIED', message: 'Only school administrators can archive workspace records.', requestId: res.locals.requestId });
        const parsedModule = workspaceModule.safeParse(req.params.module);
        if (!parsedModule.success)
            return res.status(404).json({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.', requestId: res.locals.requestId });
        const schoolId = req.session.activeSchoolId;
        await forTenant(schoolId, async (tx) => {
            const record = await tx.schoolModuleRecord.findFirst({ where: { id: req.params.id, schoolId, module: parsedModule.data, archivedAt: null } });
            if (!record)
                throw Object.assign(new Error('Record not found.'), { status: 404, code: 'RECORD_NOT_FOUND' });
            await tx.schoolModuleRecord.update({ where: { id: record.id }, data: { archivedAt: new Date() } });
            await tx.auditLog.create({ data: { schoolId, actorId: req.session.userId, action: 'workspace.record_archived', entityType: 'school_module_record', entityId: record.id, metadata: { module: record.module, title: record.title } } });
        });
        return res.status(204).end();
    }
    catch (error) {
        return next(error);
    }
});
