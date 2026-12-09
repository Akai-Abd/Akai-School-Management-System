import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { paymentCreateSchema } from '@akai/contracts';
import { forTenant } from '../db.js';
import { requireAuth, requireRole, requireSchool } from '../authz.js';
export const feesRouter = Router();
feesRouter.use(requireAuth, requireSchool);
const invoiceSchema = z.object({ studentId: z.string().uuid(), description: z.string().trim().min(1).max(240), amount: z.number().positive().max(100_000_000), dueDate: z.string().date() });
feesRouter.get('/invoices', requireRole('school_admin', 'accountant', 'parent', 'student'), async (req, res, next) => {
    try {
        const schoolId = req.session.activeSchoolId;
        const data = await forTenant(schoolId, (tx) => tx.invoice.findMany({ where: { schoolId, status: { not: 'cancelled' } }, include: { student: { select: { firstName: true, lastName: true, admissionNumber: true } }, allocations: { select: { amount: true } } }, orderBy: [{ dueDate: 'asc' }, { number: 'asc' }], take: 200 }));
        return res.json({ data: data.map((invoice) => ({ ...invoice, amount: invoice.amount.toString(), paid: invoice.allocations.reduce((sum, allocation) => sum + Number(allocation.amount), 0).toFixed(2) })) });
    }
    catch (e) {
        return next(e);
    }
});
feesRouter.post('/invoices', requireRole('school_admin', 'accountant'), async (req, res, next) => {
    try {
        const parsed = invoiceSchema.safeParse(req.body);
        if (!parsed.success)
            return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Check the invoice details.', details: parsed.error.flatten(), requestId: res.locals.requestId });
        const idempotencyKey = req.get('Idempotency-Key');
        if (!idempotencyKey || idempotencyKey.length > 100)
            return res.status(400).json({ code: 'IDEMPOTENCY_KEY_REQUIRED', message: 'Provide an Idempotency-Key.', requestId: res.locals.requestId });
        const schoolId = req.session.activeSchoolId;
        const result = await forTenant(schoolId, async (tx) => {
            await tx.$queryRaw `SELECT pg_advisory_xact_lock(hashtextextended(${`${schoolId}:invoice:${idempotencyKey}`}, 0))`;
            const existing = await tx.invoice.findFirst({ where: { schoolId, idempotencyKey } });
            if (existing) {
                const sameRequest = existing.studentId === parsed.data.studentId && existing.description === parsed.data.description && existing.amount.equals(new Prisma.Decimal(parsed.data.amount.toFixed(2))) && existing.dueDate.toISOString().slice(0, 10) === parsed.data.dueDate;
                if (!sameRequest)
                    throw Object.assign(new Error('This Idempotency-Key was already used for a different invoice.'), { status: 409, code: 'IDEMPOTENCY_CONFLICT' });
                return { invoice: existing, replay: true };
            }
            const student = await tx.student.findFirst({ where: { id: parsed.data.studentId, schoolId, status: 'active' }, select: { id: true } });
            if (!student)
                throw Object.assign(new Error('Student not found.'), { status: 404, code: 'STUDENT_NOT_FOUND' });
            const sequence = await tx.$queryRaw `INSERT INTO "DocumentSequence" (id, "schoolId", kind, prefix, "nextValue", padding, "updatedAt") VALUES (gen_random_uuid(), ${schoolId}::uuid, 'invoice', 'INV-', 1, 6, now()) ON CONFLICT ("schoolId", kind) DO UPDATE SET "nextValue" = "DocumentSequence"."nextValue" + 1, "updatedAt" = now() RETURNING "nextValue" AS value`;
            const number = `INV-${String(sequence[0].value).padStart(6, '0')}`;
            const invoice = await tx.invoice.create({ data: { schoolId, studentId: student.id, number, description: parsed.data.description, idempotencyKey, amount: new Prisma.Decimal(parsed.data.amount.toFixed(2)), dueDate: new Date(`${parsed.data.dueDate}T00:00:00.000Z`) } });
            await tx.auditLog.create({ data: { schoolId, actorId: req.session.userId, action: 'fees.invoice_created', entityType: 'invoice', entityId: invoice.id, metadata: { number, amount: parsed.data.amount.toFixed(2) } } });
            return { invoice, replay: false };
        });
        return res.status(result.replay ? 200 : 201).json({ data: result.invoice, replay: result.replay });
    }
    catch (e) {
        return next(e);
    }
});
feesRouter.post('/payments', requireRole('school_admin', 'accountant'), async (req, res, next) => {
    try {
        const parsed = paymentCreateSchema.safeParse(req.body);
        if (!parsed.success)
            return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Check the payment details.', details: parsed.error.flatten(), requestId: res.locals.requestId });
        const idempotencyKey = req.get('Idempotency-Key');
        if (!idempotencyKey || idempotencyKey.length > 100)
            return res.status(400).json({ code: 'IDEMPOTENCY_KEY_REQUIRED', message: 'Provide an Idempotency-Key.', requestId: res.locals.requestId });
        const schoolId = req.session.activeSchoolId;
        const result = await forTenant(schoolId, async (tx) => {
            await tx.$queryRaw `SELECT pg_advisory_xact_lock(hashtextextended(${`${schoolId}:payment:${idempotencyKey}`}, 0))`;
            const existing = await tx.payment.findFirst({ where: { schoolId, idempotencyKey }, include: { allocations: true } });
            if (existing) {
                const sameRequest = existing.studentId === parsed.data.studentId && existing.amount.equals(new Prisma.Decimal(parsed.data.amount.toFixed(2))) && existing.method === parsed.data.method && (existing.reference ?? '') === (parsed.data.reference ?? '');
                if (!sameRequest)
                    throw Object.assign(new Error('This Idempotency-Key was already used for a different payment.'), { status: 409, code: 'IDEMPOTENCY_CONFLICT' });
                return { payment: existing, replay: true };
            }
            const student = await tx.student.findFirst({ where: { id: parsed.data.studentId, schoolId, status: 'active' }, select: { id: true } });
            if (!student)
                throw Object.assign(new Error('Student not found.'), { status: 404, code: 'STUDENT_NOT_FOUND' });
            await tx.$queryRaw `SELECT id FROM "Invoice" WHERE "schoolId" = ${schoolId}::uuid AND "studentId" = ${student.id}::uuid AND status <> 'cancelled' ORDER BY "dueDate", "number" FOR UPDATE`;
            const invoices = await tx.invoice.findMany({ where: { schoolId, studentId: student.id, status: { not: 'cancelled' } }, include: { allocations: { select: { amount: true } } }, orderBy: [{ dueDate: 'asc' }, { number: 'asc' }] });
            const amountCents = Math.round(parsed.data.amount * 100);
            const sequence = await tx.$queryRaw `INSERT INTO "DocumentSequence" (id, "schoolId", kind, prefix, "nextValue", padding, "updatedAt") VALUES (gen_random_uuid(), ${schoolId}::uuid, 'receipt', 'RCT-', 1, 6, now()) ON CONFLICT ("schoolId", kind) DO UPDATE SET "nextValue" = "DocumentSequence"."nextValue" + 1, "updatedAt" = now() RETURNING "nextValue" AS value`;
            const payment = await tx.payment.create({ data: { schoolId, studentId: student.id, receiptNo: `RCT-${String(sequence[0].value).padStart(6, '0')}`, amount: new Prisma.Decimal((amountCents / 100).toFixed(2)), method: parsed.data.method, ...(parsed.data.reference ? { reference: parsed.data.reference } : {}), receivedAt: parsed.data.receivedAt ? new Date(parsed.data.receivedAt) : new Date(), idempotencyKey, createdById: req.session.userId } });
            let remaining = amountCents;
            for (const invoice of invoices) {
                const paidCents = invoice.allocations.reduce((sum, item) => sum + Math.round(Number(item.amount) * 100), 0);
                const dueCents = Math.max(0, Math.round(Number(invoice.amount) * 100) - paidCents);
                const allocationCents = Math.min(dueCents, remaining);
                if (!allocationCents)
                    continue;
                await tx.paymentAllocation.create({ data: { schoolId, paymentId: payment.id, invoiceId: invoice.id, amount: new Prisma.Decimal((allocationCents / 100).toFixed(2)) } });
                remaining -= allocationCents;
                await tx.invoice.update({ where: { id: invoice.id }, data: { status: allocationCents === dueCents ? 'paid' : 'partially_paid' } });
                if (!remaining)
                    break;
            }
            if (remaining > 0)
                await tx.studentCredit.create({ data: { schoolId, studentId: student.id, paymentId: payment.id, amount: new Prisma.Decimal((remaining / 100).toFixed(2)) } });
            await tx.financialEvent.create({ data: { schoolId, eventType: 'fee.payment_recorded', sourceType: 'payment', sourceId: payment.id, amount: payment.amount, createdById: req.session.userId, payload: { method: payment.method, receiptNo: payment.receiptNo } } });
            await tx.auditLog.create({ data: { schoolId, actorId: req.session.userId, action: 'fees.payment_recorded', entityType: 'payment', entityId: payment.id, metadata: { receiptNo: payment.receiptNo, amount: payment.amount.toString(), method: payment.method } } });
            return { payment, replay: false };
        });
        return res.status(result.replay ? 200 : 201).json({ data: result.payment, replay: result.replay });
    }
    catch (e) {
        return next(e);
    }
});
