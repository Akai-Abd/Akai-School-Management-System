import { z } from 'zod';

export const attendanceStatusSchema = z.enum(['present', 'absent', 'late', 'half_day', 'on_leave', 'excused']);
export const paymentMethodSchema = z.enum(['cash', 'cheque', 'demand_draft', 'bank_transfer', 'upi', 'card_pos']);

/** Positive currency amount with at most two decimal places (minimum 0.01). */
export const currencyAmountSchema = z.number()
  .min(0.01, 'Amount must be at least 0.01.')
  .max(100_000_000)
  .refine((value) => Math.abs(Math.round(value * 100) - value * 100) < 1e-6, {
    message: 'Amount can have at most two decimal places.',
  });

export const studentCreateSchema = z.object({
  admissionNumber: z.string().trim().min(1).max(40),
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().max(80).default(''),
  dateOfBirth: z.string().date().optional(),
  gender: z.enum(['female', 'male', 'other', 'unspecified']).default('unspecified'),
  classId: z.string().uuid(),
  sectionId: z.string().uuid(),
});
export const attendanceBatchSchema = z.object({
  date: z.string().date(),
  sectionId: z.string().uuid(),
  entries: z.array(z.object({ studentId: z.string().uuid(), status: attendanceStatusSchema, note: z.string().trim().max(240).optional() })).min(1).max(200),
}).superRefine((batch, ctx) => {
  const ids = batch.entries.map((entry) => entry.studentId);
  if (new Set(ids).size !== ids.length) ctx.addIssue({ code: 'custom', message: 'A student can appear only once in a batch.', path: ['entries'] });
});
export const paymentCreateSchema = z.object({
  studentId: z.string().uuid(),
  amount: currencyAmountSchema,
  method: paymentMethodSchema,
  reference: z.string().trim().max(120).optional(),
  receivedAt: z.string().datetime().optional(),
});
export type StudentCreate = z.infer<typeof studentCreateSchema>;
export type AttendanceBatch = z.infer<typeof attendanceBatchSchema>;
export type PaymentCreate = z.infer<typeof paymentCreateSchema>;

export const apiErrorSchema = z.object({ code: z.string(), message: z.string(), details: z.unknown().optional(), requestId: z.string() });
