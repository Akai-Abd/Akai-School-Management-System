import { z } from 'zod';

export const attendanceStatusSchema = z.enum(['present', 'absent', 'late', 'half_day', 'on_leave', 'excused']);
export const paymentMethodSchema = z.enum(['cash', 'cheque', 'demand_draft', 'bank_transfer', 'upi', 'card_pos']);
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
  amount: z.number().positive().max(100_000_000),
  method: paymentMethodSchema,
  reference: z.string().trim().max(120).optional(),
  receivedAt: z.string().datetime().optional(),
});
export type StudentCreate = z.infer<typeof studentCreateSchema>;
export type AttendanceBatch = z.infer<typeof attendanceBatchSchema>;
export type PaymentCreate = z.infer<typeof paymentCreateSchema>;

export const apiErrorSchema = z.object({ code: z.string(), message: z.string(), details: z.unknown().optional(), requestId: z.string() });
