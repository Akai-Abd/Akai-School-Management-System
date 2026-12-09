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

// --- SaaS Subscription, Direct UPI & WhatsApp License Contracts ---

export const INSTALLATION_ID_REGEX = /^[A-Z]{2,6}-INST(?:-[A-Z0-9]{4}){3}$/;
export const installationIdSchema = z.string().trim().toUpperCase().regex(INSTALLATION_ID_REGEX, {
  message: 'Installation ID must match PREFIX-INST-XXXX-XXXX-XXXX (e.g. AKAI-INST-1234-ABCD-5678).',
});

export function normalizeWhatsappPhone(raw: string): string {
  const cleaned = raw.replace(/[\s()-]/g, '');
  if (/^[6-9]\d{9}$/.test(cleaned)) return `+91${cleaned}`;
  if (/^91[6-9]\d{9}$/.test(cleaned)) return `+${cleaned}`;
  return cleaned.startsWith('+') ? cleaned : `+${cleaned}`;
}

export const whatsappPhoneSchema = z.string().trim().transform(normalizeWhatsappPhone).refine(
  (v) => /^\+[1-9]\d{7,14}$/.test(v),
  { message: 'Enter a valid WhatsApp number with country code (e.g. +919876543210).' },
);

export const billingCycleSchema = z.enum(['monthly', 'quarterly', 'half_yearly', 'yearly', 'custom']);
export const transferPolicySchema = z.enum(['keep_expiry', 'reset_from_transfer']);
export const discountTypeSchema = z.enum(['percent', 'flat']);

export const planInputSchema = z.object({
  productId: z.string().uuid(),
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{2,40}$/),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).default(''),
  billingCycle: billingCycleSchema,
  durationDays: z.number().int().min(1).max(3650),
  pricePaise: z.number().int().min(0).max(1_000_000_000),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).default('INR'),
  gstRateBps: z.number().int().min(0).max(5000).default(1800),
  maxActivations: z.number().int().min(1).max(1000).default(1),
  features: z.array(z.string().trim().min(1).max(160)).max(30).default([]),
  limits: z.record(z.union([z.string(), z.number(), z.boolean()])).default({}),
  isPublic: z.boolean().default(true),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(10_000).default(0),
});

export const couponInputSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{2,40}$/),
  discountType: discountTypeSchema,
  discountValue: z.number().int().min(1).max(100_000_000),
  maxRedemptions: z.number().int().min(1).max(1_000_000).nullable().optional(),
  validFrom: z.string().datetime().nullable().optional(),
  validUntil: z.string().datetime().nullable().optional(),
  active: z.boolean().default(true),
  applicablePlanIds: z.array(z.string().uuid()).default([]),
}).superRefine((c, ctx) => {
  if (c.discountType === 'percent' && c.discountValue > 100) {
    ctx.addIssue({ code: 'custom', message: 'Percentage discount cannot exceed 100%.', path: ['discountValue'] });
  }
});

export const upiBillingConfigSchema = z.object({
  upiVpa: z.string().trim().min(3).max(120).regex(/^[a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+$/, 'Enter a valid UPI ID (e.g. name@okaxis).'),
  upiPayeeName: z.string().trim().min(2).max(120),
  bankName: z.string().trim().max(120).optional().default(''),
  accountName: z.string().trim().max(120).optional().default(''),
  accountNumber: z.string().trim().max(40).optional().default(''),
  ifscCode: z.string().trim().toUpperCase().max(20).optional().default(''),
  paymentNote: z.string().trim().max(240).optional().default(''),
  whatsappSupportNumber: whatsappPhoneSchema,
});

export const PASSWORD_MIN_LENGTH = 8;
export const passwordSchema = z.string().min(PASSWORD_MIN_LENGTH).max(128);

export const customerRegisterSchema = z.object({
  name: z.string().trim().min(2).max(160),
  email: z.string().trim().email().max(254).transform((v) => v.toLowerCase()),
  password: passwordSchema,
  whatsappNumber: whatsappPhoneSchema,
  companyOrSchoolName: z.string().trim().min(2).max(160),
  gstin: z.string().trim().toUpperCase().max(20).optional(),
  billingAddress: z.string().trim().max(400).optional(),
});

export const saasOrderCreateSchema = z.object({
  planId: z.string().uuid(),
  couponCode: z.string().trim().toUpperCase().max(40).optional(),
  whatsappNumber: whatsappPhoneSchema.optional(),
  installationId: installationIdSchema.optional(),
  orderType: z.enum(['new', 'renewal', 'upgrade', 'downgrade']).default('new'),
  subscriptionId: z.string().uuid().optional(),
});

const optionalInstallationIdSchema = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  installationIdSchema.optional(),
);

export const utrSubmissionSchema = z.object({
  method: z.enum(['upi', 'qr', 'bank_transfer', 'cash']).default('upi'),
  utrOrReference: z.string().trim().min(4).max(80),
  payerUpiId: z.string().trim().max(120).optional(),
  notes: z.string().trim().max(240).optional(),
  installationId: optionalInstallationIdSchema,
});

export const adminConfirmPaymentSchema = z.object({
  utrOrReference: z.string().trim().min(4).max(80),
  method: z.enum(['upi', 'qr', 'bank_transfer', 'cash']).default('upi'),
  reason: z.string().trim().min(3).max(240),
  autoIssueIfInstallationPresent: z.boolean().default(true),
  installationId: optionalInstallationIdSchema,
});

export const licenseIssueInputSchema = z.object({
  customerId: z.string().uuid(),
  subscriptionId: z.string().uuid().optional(),
  planId: z.string().uuid(),
  installationId: installationIdSchema,
  customExpiresAt: z.string().datetime().optional(),
  issueType: z.enum(['initial', 'renewal', 'transfer', 'replacement', 'manual']).default('manual'),
  reason: z.string().trim().min(3).max(240).optional(),
});

export const licenseTransferInputSchema = z.object({
  deactivationCode: z.string().trim().min(16).max(4000),
  newInstallationId: installationIdSchema,
  policy: transferPolicySchema.default('keep_expiry'),
  reason: z.string().trim().max(240).optional(),
});

export const whatsappConfigInputSchema = z.object({
  phoneNumberId: z.string().trim().max(80).default(''),
  wabaId: z.string().trim().max(80).default(''),
  accessToken: z.string().trim().max(500).optional(),
  verifyToken: z.string().trim().max(200).optional(),
  webhookSecret: z.string().trim().max(200).optional(),
  reminderDays: z.array(z.number().int().min(1).max(90)).min(1).max(10).default([7, 3, 1]),
  autoIssueOnInstallId: z.boolean().default(true),
  supportNumber: whatsappPhoneSchema,
});

export const whatsappTemplateInputSchema = z.object({
  name: z.string().trim().min(2).max(120),
  category: z.enum(['utility', 'marketing', 'authentication']).default('utility'),
  language: z.string().trim().min(2).max(16).default('en'),
  bodyPreview: z.string().trim().min(2).max(1024),
  metaStatus: z.enum(['approved', 'pending', 'rejected']).default('approved'),
  workflowEvent: z.enum(['welcome', 'order_created', 'payment_confirmed', 'request_install_id', 'license_delivered', 'expiry_reminder', 'renewal_prompt', 'transfer_update', 'custom']).default('custom'),
});

export const whatsappManualSendSchema = z.object({
  toNumber: whatsappPhoneSchema,
  customerId: z.string().uuid().optional(),
  message: z.string().trim().min(1).max(2000),
  templateName: z.string().trim().max(120).optional(),
});

export function calculateOrderTotals(
  pricePaise: number,
  gstRateBps: number,
  coupon?: { discountType: 'percent' | 'flat'; discountValue: number } | null,
) {
  const subtotalPaise = Math.max(0, Math.trunc(pricePaise));
  let discountPaise = 0;
  if (coupon) {
    discountPaise =
      coupon.discountType === 'percent'
        ? Math.floor((subtotalPaise * coupon.discountValue) / 100)
        : Math.min(subtotalPaise, coupon.discountValue);
  }
  const taxablePaise = Math.max(0, subtotalPaise - discountPaise);
  const gstPaise = Math.round((taxablePaise * gstRateBps) / 10_000);
  const totalPaise = taxablePaise + gstPaise;
  return { subtotalPaise, discountPaise, taxablePaise, gstPaise, totalPaise };
}

export type PlanInput = z.infer<typeof planInputSchema>;
export type CouponInput = z.infer<typeof couponInputSchema>;
export type UpiBillingConfigInput = z.infer<typeof upiBillingConfigSchema>;
export type CustomerRegisterInput = z.infer<typeof customerRegisterSchema>;
export type SaasOrderCreateInput = z.infer<typeof saasOrderCreateSchema>;
export type UtrSubmissionInput = z.infer<typeof utrSubmissionSchema>;
export type LicenseIssueInput = z.infer<typeof licenseIssueInputSchema>;
export type LicenseTransferInput = z.infer<typeof licenseTransferInputSchema>;
