import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { currencyAmountSchema, paymentCreateSchema } from '@akai/contracts';
import { forTenant } from '../db.js';
import { requireAuth, requireRole, requireSchool } from '../authz.js';

export const feesRouter = Router();
feesRouter.use(requireAuth, requireSchool);

const invoiceSchema = z.object({
  studentId: z.string().uuid(),
  description: z.string().trim().min(1).max(240),
  amount: currencyAmountSchema,
  dueDate: z.string().date(),
});

const toCents = (value: number | Prisma.Decimal) => Math.round(Number(value) * 100);
const centsToDecimal = (cents: number) => new Prisma.Decimal((cents / 100).toFixed(2));

feesRouter.get('/invoices', requireRole('school_admin', 'accountant'), async (req, res, next) => {
  try {
    const schoolId = req.session.activeSchoolId!;
    const pageSize = Math.min(200, Math.max(1, Math.trunc(Number(req.query.pageSize)) || 200));
    const page = Math.min(10_000, Math.max(1, Math.trunc(Number(req.query.page)) || 1));

    const { rows, summaryRows } = await forTenant(schoolId, async (tx) => {
      const [invoices, summary] = await Promise.all([
        tx.invoice.findMany({
          where: { schoolId, status: { not: 'cancelled' } },
          include: {
            student: { select: { firstName: true, lastName: true, admissionNumber: true } },
            allocations: { select: { amount: true } },
          },
          orderBy: [{ dueDate: 'asc' }, { number: 'asc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        tx.$queryRaw<Array<{ total_invoices: number; outstanding_total: string }>>`
          SELECT
            COUNT(*)::int AS total_invoices,
            COALESCE(SUM(GREATEST(i.amount - COALESCE(a.paid, 0), 0)), 0)::text AS outstanding_total
          FROM "Invoice" i
          LEFT JOIN (
            SELECT "invoiceId", SUM(amount) AS paid
            FROM "PaymentAllocation"
            WHERE "schoolId" = ${schoolId}::uuid
            GROUP BY "invoiceId"
          ) a ON a."invoiceId" = i.id
          WHERE i."schoolId" = ${schoolId}::uuid AND i.status <> 'cancelled'
        `,
      ]);
      return { rows: invoices, summaryRows: summary };
    });

    const summary = {
      totalInvoices: summaryRows[0]?.total_invoices ?? 0,
      outstandingTotal: summaryRows[0]?.outstanding_total ?? '0.00',
    };
    return res.json({
      data: rows.map((invoice) => {
        const paidCents = invoice.allocations.reduce((sum, allocation) => sum + toCents(allocation.amount), 0);
        return { ...invoice, amount: invoice.amount.toString(), paid: (paidCents / 100).toFixed(2) };
      }),
      page,
      pageSize,
      summary,
    });
  } catch (e) { return next(e); }
});

feesRouter.post('/invoices', requireRole('school_admin', 'accountant'), async (req, res, next) => {
  try {
    const parsed = invoiceSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Check the invoice details.', details: parsed.error.flatten(), requestId: res.locals.requestId });
    const idempotencyKey = req.get('Idempotency-Key');
    if (!idempotencyKey || idempotencyKey.length > 100) return res.status(400).json({ code: 'IDEMPOTENCY_KEY_REQUIRED', message: 'Provide an Idempotency-Key.', requestId: res.locals.requestId });
    const schoolId = req.session.activeSchoolId!;
    const amountDecimal = centsToDecimal(toCents(parsed.data.amount));

    const result = await forTenant(schoolId, async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${schoolId}:invoice:${idempotencyKey}`}, 0))`;
      const existing = await tx.invoice.findFirst({ where: { schoolId, idempotencyKey } });
      if (existing) {
        const sameRequest = existing.studentId === parsed.data.studentId && existing.description === parsed.data.description && existing.amount.equals(amountDecimal) && existing.dueDate.toISOString().slice(0, 10) === parsed.data.dueDate;
        if (!sameRequest) throw Object.assign(new Error('This Idempotency-Key was already used for a different invoice.'), { status: 409, code: 'IDEMPOTENCY_CONFLICT' });
        return { invoice: existing, replay: true };
      }
      const student = await tx.student.findFirst({ where: { id: parsed.data.studentId, schoolId, status: 'active', archivedAt: null }, select: { id: true } });
      if (!student) throw Object.assign(new Error('Student not found.'), { status: 404, code: 'STUDENT_NOT_FOUND' });
      const school = await tx.school.findUnique({ where: { id: schoolId }, select: { invoicePrefix: true } });
      const prefix = school?.invoicePrefix || 'INV-';
      const sequence = await tx.$queryRaw<Array<{ value: bigint }>>`INSERT INTO "DocumentSequence" (id, "schoolId", kind, prefix, "nextValue", padding, "updatedAt") VALUES (gen_random_uuid(), ${schoolId}::uuid, 'invoice', ${prefix}, 1, 6, now()) ON CONFLICT ("schoolId", kind) DO UPDATE SET "nextValue" = "DocumentSequence"."nextValue" + 1, "updatedAt" = now() RETURNING "nextValue" AS value`;
      const number = `${prefix}${String(sequence[0]!.value).padStart(6, '0')}`;
      const invoice = await tx.invoice.create({ data: { schoolId, studentId: student.id, number, description: parsed.data.description, idempotencyKey, amount: amountDecimal, dueDate: new Date(`${parsed.data.dueDate}T00:00:00.000Z`) } });
      await tx.auditLog.create({ data: { schoolId, actorId: req.session.userId!, action: 'fees.invoice_created', entityType: 'invoice', entityId: invoice.id, metadata: { number, amount: amountDecimal.toString() } } });
      return { invoice, replay: false };
    });
    return res.status(result.replay ? 200 : 201).json({ data: result.invoice, replay: result.replay });
  } catch (e) { return next(e); }
});

feesRouter.post('/payments', requireRole('school_admin', 'accountant'), async (req, res, next) => {
  try {
    const parsed = paymentCreateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Check the payment details.', details: parsed.error.flatten(), requestId: res.locals.requestId });
    const idempotencyKey = req.get('Idempotency-Key');
    if (!idempotencyKey || idempotencyKey.length > 100) return res.status(400).json({ code: 'IDEMPOTENCY_KEY_REQUIRED', message: 'Provide an Idempotency-Key.', requestId: res.locals.requestId });
    const schoolId = req.session.activeSchoolId!;
    const amountCents = toCents(parsed.data.amount);
    const amountDecimal = centsToDecimal(amountCents);

    const result = await forTenant(schoolId, async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${schoolId}:payment:${idempotencyKey}`}, 0))`;
      const existing = await tx.payment.findFirst({ where: { schoolId, idempotencyKey }, include: { allocations: true } });
      if (existing) {
        const sameReceivedAt = !parsed.data.receivedAt || existing.receivedAt.getTime() === new Date(parsed.data.receivedAt).getTime();
        const sameRequest = existing.studentId === parsed.data.studentId && existing.amount.equals(amountDecimal) && existing.method === parsed.data.method && (existing.reference ?? '') === (parsed.data.reference ?? '') && sameReceivedAt;
        if (!sameRequest) throw Object.assign(new Error('This Idempotency-Key was already used for a different payment.'), { status: 409, code: 'IDEMPOTENCY_CONFLICT' });
        return { payment: existing, replay: true };
      }
      // Lock the student row so concurrent payments for the same student serialize cleanly even with zero invoices.
      const lockedStudents = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "Student" WHERE id = ${parsed.data.studentId}::uuid AND "schoolId" = ${schoolId}::uuid AND status = 'active' AND "archivedAt" IS NULL FOR UPDATE`;
      const student = lockedStudents[0];
      if (!student) throw Object.assign(new Error('Student not found.'), { status: 404, code: 'STUDENT_NOT_FOUND' });

      const school = await tx.school.findUnique({ where: { id: schoolId }, select: { receiptPrefix: true } });
      const prefix = school?.receiptPrefix || 'RCT-';
      const invoices = await tx.invoice.findMany({ where: { schoolId, studentId: student.id, status: { in: ['issued', 'partially_paid'] } }, include: { allocations: { select: { amount: true } } }, orderBy: [{ dueDate: 'asc' }, { number: 'asc' }] });
      const sequence = await tx.$queryRaw<Array<{ value: bigint }>>`INSERT INTO "DocumentSequence" (id, "schoolId", kind, prefix, "nextValue", padding, "updatedAt") VALUES (gen_random_uuid(), ${schoolId}::uuid, 'receipt', ${prefix}, 1, 6, now()) ON CONFLICT ("schoolId", kind) DO UPDATE SET "nextValue" = "DocumentSequence"."nextValue" + 1, "updatedAt" = now() RETURNING "nextValue" AS value`;
      const payment = await tx.payment.create({ data: { schoolId, studentId: student.id, receiptNo: `${prefix}${String(sequence[0]!.value).padStart(6, '0')}`, amount: amountDecimal, method: parsed.data.method, ...(parsed.data.reference ? { reference: parsed.data.reference } : {}), receivedAt: parsed.data.receivedAt ? new Date(parsed.data.receivedAt) : new Date(), idempotencyKey, createdById: req.session.userId! } });

      let remaining = amountCents;
      for (const invoice of invoices) {
        const paidCents = invoice.allocations.reduce((sum, item) => sum + toCents(item.amount), 0);
        const dueCents = Math.max(0, toCents(invoice.amount) - paidCents);
        const allocationCents = Math.min(dueCents, remaining);
        if (!allocationCents) continue;
        await tx.paymentAllocation.create({ data: { schoolId, paymentId: payment.id, invoiceId: invoice.id, amount: centsToDecimal(allocationCents) } });
        remaining -= allocationCents;
        await tx.invoice.update({ where: { id: invoice.id }, data: { status: allocationCents === dueCents ? 'paid' : 'partially_paid' } });
        if (!remaining) break;
      }
      if (remaining > 0) await tx.studentCredit.create({ data: { schoolId, studentId: student.id, paymentId: payment.id, amount: centsToDecimal(remaining) } });
      await tx.financialEvent.create({ data: { schoolId, eventType: 'fee.payment_recorded', sourceType: 'payment', sourceId: payment.id, amount: payment.amount, createdById: req.session.userId!, payload: { method: payment.method, receiptNo: payment.receiptNo } } });
      await tx.auditLog.create({ data: { schoolId, actorId: req.session.userId!, action: 'fees.payment_recorded', entityType: 'payment', entityId: payment.id, metadata: { receiptNo: payment.receiptNo, amount: payment.amount.toString(), method: payment.method } } });
      return { payment, replay: false };
    });
    return res.status(result.replay ? 200 : 201).json({ data: result.payment, replay: result.replay });
  } catch (e) { return next(e); }
});
