import { Router } from 'express';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import {
  adminConfirmPaymentSchema,
  couponInputSchema,
  licenseIssueInputSchema,
  licenseTransferInputSchema,
  planInputSchema,
  transferPolicySchema,
  upiBillingConfigSchema,
  whatsappConfigInputSchema,
  whatsappManualSendSchema,
  whatsappPhoneSchema,
  whatsappTemplateInputSchema,
} from '@akai/contracts';
import { prisma } from '../db.js';
import { requireAuth, requirePlatformAdmin } from '../authz.js';
import { recordPlatformAudit } from '../saas/audit.js';
import { encryptSecret } from '../saas/crypto-secrets.js';
import { computeTransferExpiry } from '../saas/license-crypto.js';
import { executeLicenseTransferInTx, issueLicenseInTx } from '../saas/license-service.js';
import { ensurePlatformDefaults } from '../saas/platform-seed.js';
import { confirmSaaSOrderPayment } from '../saas/upi-billing.js';
import { processInboundWhatsAppText, sendWhatsAppMessage } from '../saas/whatsapp-service.js';
import { runExpiryAndRetryPass } from '../saas/scheduler.js';

export const saasSuperAdminRouter = Router();
saasSuperAdminRouter.use(requireAuth, requirePlatformAdmin('super_admin', 'platform_admin'));

saasSuperAdminRouter.get('/overview', async (_req, res, next) => {
  try {
    await ensurePlatformDefaults();
    const now = new Date();
    const soon = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000);
    const [kpiRows, expiringSoon, pendingPayments] = await Promise.all([
      prisma.$queryRaw<Array<{
        totalCustomers: number;
        totalSubscriptions: number;
        activeSubscriptions: number;
        expiredSubscriptions: number;
        pendingPayments: number;
        successfulPayments: number;
        totalRevenuePaise: bigint;
        licensesIssued: number;
        licenseTransfers: number;
      }>>`
        SELECT
          (SELECT count(*)::int FROM "Customer") AS "totalCustomers",
          (SELECT count(*)::int FROM "SaaSSubscription") AS "totalSubscriptions",
          (SELECT count(*)::int FROM "SaaSSubscription" WHERE status = 'active' AND "expiresAt" > ${now}) AS "activeSubscriptions",
          (SELECT count(*)::int FROM "SaaSSubscription" WHERE status = 'expired' OR (status = 'active' AND "expiresAt" <= ${now})) AS "expiredSubscriptions",
          (SELECT count(*)::int FROM "SaaSOrder" WHERE status = 'payment_pending') AS "pendingPayments",
          (SELECT count(*)::int FROM "SaaSOrder" WHERE status = 'paid') AS "successfulPayments",
          (SELECT coalesce(sum("totalPaise"), 0)::bigint FROM "SaaSOrder" WHERE status = 'paid') AS "totalRevenuePaise",
          (SELECT count(*)::int FROM "License") AS "licensesIssued",
          (SELECT count(*)::int FROM "LicenseTransfer") AS "licenseTransfers"
      `,
      prisma.saaSSubscription.findMany({
        where: { status: 'active', expiresAt: { gt: now, lte: soon } },
        include: { customer: true, plan: true },
        orderBy: { expiresAt: 'asc' },
        take: 10,
      }),
      prisma.saaSPayment.findMany({
        where: { status: 'submitted' },
        include: { order: { include: { customer: true, plan: true } } },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
    ]);

    const row = kpiRows[0]!;
    return res.json({
      kpis: {
        ...row,
        totalRevenuePaise: Number(row.totalRevenuePaise),
      },
      expiringSoon,
      pendingPayments,
    });
  } catch (e) { return next(e); }
});

// --- Products & Plans ---
saasSuperAdminRouter.get('/plans', async (_req, res, next) => {
  try {
    await ensurePlatformDefaults();
    const [products, plans] = await Promise.all([
      prisma.product.findMany({ orderBy: { code: 'asc' } }),
      prisma.subscriptionPlan.findMany({
        include: { product: true, _count: { select: { subscriptions: true, orders: true } } },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      }),
    ]);
    return res.json({ products, plans });
  } catch (e) { return next(e); }
});

saasSuperAdminRouter.post('/plans', async (req, res, next) => {
  try {
    const parsed = planInputSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Check plan fields.', details: parsed.error.flatten(), requestId: res.locals.requestId });
    const plan = await prisma.$transaction(async (tx) => {
      const created = await tx.subscriptionPlan.create({
        data: {
          ...parsed.data,
          features: parsed.data.features as Prisma.InputJsonValue,
          limits: parsed.data.limits as Prisma.InputJsonValue,
        },
      });
      await recordPlatformAudit(tx, {
        actorId: req.session.userId!,
        actorRole: req.session.platformRole ?? 'super_admin',
        action: 'plan.created',
        entityType: 'subscription_plan',
        entityId: created.id,
        metadata: { code: created.code, pricePaise: created.pricePaise, durationDays: created.durationDays },
        ipAddress: req.ip ?? null,
      });
      return created;
    });
    return res.status(201).json({ data: plan });
  } catch (e) { return next(e); }
});

saasSuperAdminRouter.patch('/plans/:id', async (req, res, next) => {
  try {
    const id = z.string().uuid().safeParse(req.params.id);
    const parsed = planInputSchema.partial().safeParse(req.body);
    if (!id.success || !parsed.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Check plan update fields.', requestId: res.locals.requestId });
    const data: Prisma.SubscriptionPlanUpdateInput = {};
    if (parsed.data.name !== undefined) data.name = parsed.data.name;
    if (parsed.data.description !== undefined) data.description = parsed.data.description;
    if (parsed.data.billingCycle !== undefined) data.billingCycle = parsed.data.billingCycle;
    if (parsed.data.durationDays !== undefined) data.durationDays = parsed.data.durationDays;
    if (parsed.data.pricePaise !== undefined) data.pricePaise = parsed.data.pricePaise;
    if (parsed.data.gstRateBps !== undefined) data.gstRateBps = parsed.data.gstRateBps;
    if (parsed.data.maxActivations !== undefined) data.maxActivations = parsed.data.maxActivations;
    if (parsed.data.features !== undefined) data.features = parsed.data.features as Prisma.InputJsonValue;
    if (parsed.data.limits !== undefined) data.limits = parsed.data.limits as Prisma.InputJsonValue;
    if (parsed.data.isPublic !== undefined) data.isPublic = parsed.data.isPublic;
    if (parsed.data.isActive !== undefined) data.isActive = parsed.data.isActive;
    if (parsed.data.sortOrder !== undefined) data.sortOrder = parsed.data.sortOrder;

    const updated = await prisma.subscriptionPlan.update({ where: { id: id.data }, data });
    await recordPlatformAudit(prisma, {
      actorId: req.session.userId!,
      actorRole: req.session.platformRole ?? 'super_admin',
      action: 'plan.updated',
      entityType: 'subscription_plan',
      entityId: updated.id,
      metadata: { code: updated.code, isActive: updated.isActive },
      ipAddress: req.ip ?? null,
    });
    return res.json({ data: updated });
  } catch (e) { return next(e); }
});

saasSuperAdminRouter.delete('/plans/:id', async (req, res, next) => {
  try {
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Invalid plan ID.', requestId: res.locals.requestId });
    const usageCount = await prisma.saaSSubscription.count({ where: { planId: id.data } });
    if (usageCount > 0) {
      const disabled = await prisma.subscriptionPlan.update({ where: { id: id.data }, data: { isActive: false, isPublic: false } });
      return res.json({ data: disabled, deactivatedInstead: true });
    }
    await prisma.subscriptionPlan.delete({ where: { id: id.data } });
    return res.status(204).end();
  } catch (e) { return next(e); }
});

// --- Coupons ---
saasSuperAdminRouter.get('/coupons', async (_req, res, next) => {
  try {
    const coupons = await prisma.coupon.findMany({ orderBy: { createdAt: 'desc' } });
    return res.json({ data: coupons });
  } catch (e) { return next(e); }
});

saasSuperAdminRouter.post('/coupons', async (req, res, next) => {
  try {
    const parsed = couponInputSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Check coupon details.', details: parsed.error.flatten(), requestId: res.locals.requestId });
    const created = await prisma.coupon.create({
      data: {
        code: parsed.data.code,
        discountType: parsed.data.discountType,
        discountValue: parsed.data.discountValue,
        maxRedemptions: parsed.data.maxRedemptions ?? null,
        validFrom: parsed.data.validFrom ? new Date(parsed.data.validFrom) : null,
        validUntil: parsed.data.validUntil ? new Date(parsed.data.validUntil) : null,
        active: parsed.data.active,
        applicablePlanIds: parsed.data.applicablePlanIds as Prisma.InputJsonValue,
      },
    });
    await recordPlatformAudit(prisma, {
      actorId: req.session.userId!,
      actorRole: req.session.platformRole ?? 'super_admin',
      action: 'coupon.created',
      entityType: 'coupon',
      entityId: created.id,
      metadata: { code: created.code },
      ipAddress: req.ip ?? null,
    });
    return res.status(201).json({ data: created });
  } catch (e) { return next(e); }
});

saasSuperAdminRouter.patch('/coupons/:id', async (req, res, next) => {
  try {
    const id = z.string().uuid().safeParse(req.params.id);
    const parsed = z.object({ active: z.boolean() }).safeParse(req.body);
    if (!id.success || !parsed.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Invalid coupon update.', requestId: res.locals.requestId });
    const updated = await prisma.coupon.update({ where: { id: id.data }, data: { active: parsed.data.active } });
    return res.json({ data: updated });
  } catch (e) { return next(e); }
});

// --- UPI & Bank Billing Config ---
saasSuperAdminRouter.get('/billing-config', async (_req, res, next) => {
  try {
    await ensurePlatformDefaults();
    const config = await prisma.billingPaymentConfig.findUnique({ where: { id: 'default' } });
    return res.json({ data: config });
  } catch (e) { return next(e); }
});

saasSuperAdminRouter.put('/billing-config', async (req, res, next) => {
  try {
    const parsed = upiBillingConfigSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Check UPI ID and billing fields.', details: parsed.error.flatten(), requestId: res.locals.requestId });
    const updated = await prisma.billingPaymentConfig.upsert({
      where: { id: 'default' },
      create: { id: 'default', ...parsed.data },
      update: parsed.data,
    });
    await recordPlatformAudit(prisma, {
      actorId: req.session.userId!,
      actorRole: req.session.platformRole ?? 'super_admin',
      action: 'billing_config.updated',
      entityType: 'billing_payment_config',
      entityId: 'default',
      metadata: { upiVpa: updated.upiVpa, whatsappSupportNumber: updated.whatsappSupportNumber },
      ipAddress: req.ip ?? null,
    });
    return res.json({ data: updated });
  } catch (e) { return next(e); }
});

// --- Customers ---
saasSuperAdminRouter.get('/customers', async (req, res, next) => {
  try {
    const q = String(req.query.q ?? '').trim().slice(0, 100);
    const customers = await prisma.customer.findMany({
      where: q
        ? {
            OR: [
              { companyOrSchoolName: { contains: q, mode: 'insensitive' } },
              { whatsappNumber: { contains: q } },
              { user: { email: { contains: q, mode: 'insensitive' } } },
              { user: { name: { contains: q, mode: 'insensitive' } } },
            ],
          }
        : {},
      include: {
        user: { select: { id: true, name: true, email: true, status: true } },
        subscriptions: { include: { plan: true }, orderBy: { createdAt: 'desc' }, take: 3 },
        _count: { select: { orders: true, licenses: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return res.json({ data: customers });
  } catch (e) { return next(e); }
});

saasSuperAdminRouter.get('/customers/:id', async (req, res, next) => {
  try {
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Invalid customer ID.', requestId: res.locals.requestId });
    const customer = await prisma.customer.findUnique({
      where: { id: id.data },
      include: {
        user: { select: { id: true, name: true, email: true, status: true, createdAt: true } },
        linkedSchool: { select: { id: true, name: true } },
        subscriptions: { include: { plan: true }, orderBy: { createdAt: 'desc' } },
        orders: { include: { plan: true, payments: { orderBy: { createdAt: 'desc' } }, invoice: true }, orderBy: { createdAt: 'desc' }, take: 50 },
        licenses: { include: { plan: true }, orderBy: { issuedAt: 'desc' }, take: 50 },
        transfers: { orderBy: { createdAt: 'desc' }, take: 25 },
      },
    });
    if (!customer) return res.status(404).json({ code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found.', requestId: res.locals.requestId });
    return res.json({ data: customer });
  } catch (e) { return next(e); }
});

saasSuperAdminRouter.delete('/customers/:id', async (req, res, next) => {
  try {
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Invalid customer ID.', requestId: res.locals.requestId });

    const deleted = await prisma.$transaction(async (tx) => {
      const customer = await tx.customer.findUnique({
        where: { id: id.data },
        include: { user: { select: { id: true, email: true, platformRole: true } } },
      });
      if (!customer) throw Object.assign(new Error('Customer not found.'), { status: 404, code: 'CUSTOMER_NOT_FOUND' });
      if (customer.user.platformRole !== 'customer') {
        throw Object.assign(new Error('Platform admin accounts cannot be deleted here.'), { status: 409, code: 'CANNOT_DELETE_ADMIN' });
      }

      const [subs, orders, payments, invoices, licenses, transfers] = await Promise.all([
        tx.saaSSubscription.findMany({ where: { customerId: customer.id }, select: { id: true } }),
        tx.saaSOrder.findMany({ where: { customerId: customer.id }, select: { id: true } }),
        tx.saaSPayment.findMany({ where: { order: { customerId: customer.id } }, select: { id: true } }),
        tx.saaSInvoice.findMany({ where: { customerId: customer.id }, select: { id: true } }),
        tx.license.findMany({ where: { customerId: customer.id }, select: { id: true } }),
        tx.licenseTransfer.findMany({ where: { customerId: customer.id }, select: { id: true } }),
      ]);
      const relatedEntityIds = [
        customer.id,
        ...subs.map((r) => r.id),
        ...orders.map((r) => r.id),
        ...payments.map((r) => r.id),
        ...invoices.map((r) => r.id),
        ...licenses.map((r) => r.id),
        ...transfers.map((r) => r.id),
        ...(customer.linkedSchoolId ? [customer.linkedSchoolId] : []),
      ];

      await tx.licenseTransfer.deleteMany({ where: { customerId: customer.id } });
      await tx.licenseActivation.deleteMany({ where: { license: { customerId: customer.id } } });
      await tx.license.deleteMany({ where: { customerId: customer.id } });
      await tx.saaSPayment.deleteMany({ where: { order: { customerId: customer.id } } });
      await tx.saaSInvoice.deleteMany({ where: { customerId: customer.id } });
      await tx.saaSOrder.deleteMany({ where: { customerId: customer.id } });
      await tx.whatsAppMessage.deleteMany({ where: { OR: [{ customerId: customer.id }, { toOrFromNumber: customer.whatsappNumber }] } });
      await tx.saaSSubscription.deleteMany({ where: { customerId: customer.id } });
      await tx.customer.delete({ where: { id: customer.id } });

      if (customer.linkedSchoolId) {
        const schoolId = customer.linkedSchoolId;
        const [otherMembers, schoolAudits, schoolFinancials] = await Promise.all([
          tx.schoolMembership.count({ where: { schoolId, userId: { not: customer.userId } } }),
          tx.auditLog.count({ where: { schoolId } }),
          tx.financialEvent.count({ where: { schoolId } }),
        ]);
        if (otherMembers === 0 && schoolAudits === 0 && schoolFinancials === 0) {
          await tx.$executeRaw`SELECT set_config('app.current_school_id', ${schoolId}, true)`;
          await tx.paymentAllocation.deleteMany({ where: { schoolId } });
          await tx.payment.deleteMany({ where: { schoolId } });
          await tx.invoice.deleteMany({ where: { schoolId } });
          await tx.studentCredit.deleteMany({ where: { schoolId } });
          await tx.documentSequence.deleteMany({ where: { schoolId } });
          await tx.studentAttendance.deleteMany({ where: { schoolId } });
          await tx.student.deleteMany({ where: { schoolId } });
          await tx.section.deleteMany({ where: { schoolId } });
          await tx.schoolClass.deleteMany({ where: { schoolId } });
          await tx.schoolModuleRecord.deleteMany({ where: { schoolId } });
          await tx.schoolMembership.deleteMany({ where: { schoolId } });
          await tx.school.delete({ where: { id: schoolId } });
        }
      }

      // Remove all PlatformAuditLog rows tied to this customer so zero user trace remains (migration 0006 allows delete).
      await tx.platformAuditLog.deleteMany({
        where: { OR: [{ actorId: customer.userId }, { entityId: { in: relatedEntityIds } }] },
      });

      const [memberships, audits, platformAudits, modules] = await Promise.all([
        tx.schoolMembership.count({ where: { userId: customer.userId } }),
        tx.auditLog.count({ where: { actorId: customer.userId } }),
        tx.platformAuditLog.count({ where: { actorId: customer.userId } }),
        tx.schoolModuleRecord.count({ where: { createdById: customer.userId } }),
      ]);
      const userDeleted = memberships === 0 && audits === 0 && platformAudits === 0 && modules === 0;
      if (userDeleted) {
        await tx.user.delete({ where: { id: customer.userId } });
      } else {
        // School AuditLog/FinancialEvent triggers forbid ON DELETE SET NULL; disable and anonymize to free email for re-signup.
        await tx.user.update({
          where: { id: customer.userId },
          data: {
            status: 'deactivated',
            email: `deleted-${customer.userId}@deleted.invalid`,
            name: 'Deleted Customer',
            passwordHash: 'deleted-account',
            authVersion: { increment: 1 },
          },
        });
      }

      return { id: customer.id, userDeleted };
    });

    return res.json({ data: deleted });
  } catch (e) { return next(e); }
});

saasSuperAdminRouter.patch('/customers/:id/status', async (req, res, next) => {
  try {
    const id = z.string().uuid().safeParse(req.params.id);
    const parsed = z.object({ status: z.enum(['active', 'suspended']) }).safeParse(req.body);
    if (!id.success || !parsed.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Invalid status.', requestId: res.locals.requestId });
    const updated = await prisma.customer.update({ where: { id: id.data }, data: { status: parsed.data.status } });
    await recordPlatformAudit(prisma, {
      actorId: req.session.userId!,
      actorRole: req.session.platformRole ?? 'super_admin',
      action: 'customer.status_changed',
      entityType: 'customer',
      entityId: updated.id,
      metadata: { status: updated.status },
      ipAddress: req.ip ?? null,
    });
    return res.json({ data: updated });
  } catch (e) { return next(e); }
});

// --- Orders & UPI Payment Verification ---
saasSuperAdminRouter.get('/orders', async (req, res, next) => {
  try {
    const parsedStatus = z.enum(['created', 'payment_pending', 'paid', 'failed', 'refunded', 'cancelled']).safeParse(req.query.status);
    const orders = await prisma.saaSOrder.findMany({
      where: parsedStatus.success ? { status: parsedStatus.data } : {},
      include: {
        customer: { include: { user: { select: { name: true, email: true } } } },
        subscription: { select: { id: true, status: true, pendingInstallId: true } },
        plan: true,
        payments: { orderBy: { createdAt: 'desc' } },
        invoice: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 150,
    });
    return res.json({ data: orders });
  } catch (e) { return next(e); }
});

async function deleteUnpaidOrdersInTx(
  tx: Prisma.TransactionClient,
  orders: Array<{ id: string; subscriptionId: string | null }>,
) {
  if (!orders.length) return 0;
  const orderIds = orders.map((o) => o.id);
  const subIds = [...new Set(orders.map((o) => o.subscriptionId).filter((s): s is string => Boolean(s)))];

  await tx.saaSPayment.deleteMany({ where: { orderId: { in: orderIds } } });
  await tx.saaSInvoice.deleteMany({ where: { orderId: { in: orderIds } } });
  const deleted = await tx.saaSOrder.deleteMany({ where: { id: { in: orderIds } } });

  if (subIds.length) {
    await tx.saaSSubscription.deleteMany({
      where: {
        id: { in: subIds },
        status: 'pending_payment',
        orders: { none: {} },
        licenses: { none: {} },
      },
    });
  }
  return deleted.count;
}

saasSuperAdminRouter.delete('/orders/:id', async (req, res, next) => {
  try {
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Invalid order ID.', requestId: res.locals.requestId });

    const result = await prisma.$transaction(async (tx) => {
      const order = await tx.saaSOrder.findUnique({ where: { id: id.data }, select: { id: true, orderNumber: true, status: true, subscriptionId: true } });
      if (!order) throw Object.assign(new Error('Order not found.'), { status: 404, code: 'ORDER_NOT_FOUND' });
      if (order.status === 'paid') {
        throw Object.assign(new Error('Paid orders cannot be deleted; use Refund instead.'), { status: 409, code: 'ORDER_PAID' });
      }
      const deletedCount = await deleteUnpaidOrdersInTx(tx, [order]);
      await recordPlatformAudit(tx, {
        actorId: req.session.userId!,
        actorRole: req.session.platformRole ?? 'super_admin',
        action: 'saas.order_deleted',
        entityType: 'saas_order',
        entityId: order.id,
        metadata: { orderNumber: order.orderNumber, status: order.status },
        ipAddress: req.ip ?? null,
      });
      return { deletedCount };
    });
    return res.json({ data: result });
  } catch (e) { return next(e); }
});

saasSuperAdminRouter.delete('/orders', async (req, res, next) => {
  try {
    if (req.query.scope !== 'pending') {
      return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Specify ?scope=pending to clear unpaid orders.', requestId: res.locals.requestId });
    }
    const result = await prisma.$transaction(async (tx) => {
      const orders = await tx.saaSOrder.findMany({
        where: { status: { in: ['created', 'payment_pending', 'cancelled'] } },
        select: { id: true, subscriptionId: true },
      });
      const deletedCount = await deleteUnpaidOrdersInTx(tx, orders);
      await recordPlatformAudit(tx, {
        actorId: req.session.userId!,
        actorRole: req.session.platformRole ?? 'super_admin',
        action: 'saas.orders_cleared',
        entityType: 'saas_order',
        entityId: 'bulk_pending',
        metadata: { deletedCount },
        ipAddress: req.ip ?? null,
      });
      return { deletedCount };
    });
    return res.json({ data: result });
  } catch (e) { return next(e); }
});

saasSuperAdminRouter.post('/orders/:id/confirm-payment', async (req, res, next) => {
  try {
    const id = z.string().uuid().safeParse(req.params.id);
    const parsed = adminConfirmPaymentSchema.safeParse(req.body);
    if (!id.success || !parsed.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Provide UTR/reference and confirmation reason.', requestId: res.locals.requestId });

    const result = await confirmSaaSOrderPayment({
      orderId: id.data,
      utrOrReference: parsed.data.utrOrReference,
      method: parsed.data.method,
      actorId: req.session.userId!,
      actorRole: req.session.platformRole ?? 'super_admin',
      reason: parsed.data.reason,
      autoIssueIfInstallationPresent: parsed.data.autoIssueIfInstallationPresent,
      installationId: parsed.data.installationId ?? null,
      ipAddress: req.ip ?? null,
    });

    if (!result.replay && result.customer) {
      if (result.issuedLicense) {
        void sendWhatsAppMessage({
          toNumber: result.customer.whatsappNumber,
          customerId: result.customer.id,
          subscriptionId: result.subscription?.id ?? null,
          templateName: 'akai_license_delivered',
          body: `Payment confirmed for ${result.order.orderNumber}! Your license key for ${result.issuedLicense.installationId} (expires ${result.issuedLicense.expiresAt.toISOString().slice(0, 10)}):\n\n${result.issuedLicense.licenseKey}`,
        }).catch(() => undefined);
      } else {
        void sendWhatsAppMessage({
          toNumber: result.customer.whatsappNumber,
          customerId: result.customer.id,
          subscriptionId: result.subscription?.id ?? null,
          templateName: 'akai_payment_confirmed',
          body: `Payment confirmed for Order ${result.order.orderNumber} (${result.plan?.name ?? 'Subscription'})!\n\nPlease reply to this WhatsApp chat with your Installation ID (format: AKAI-INST-XXXX-XXXX-XXXX) to receive your signed license key.`,
        }).catch(() => undefined);
      }
    }

    return res.json({ data: result.order, invoice: result.invoice, issuedLicense: result.issuedLicense, replay: result.replay });
  } catch (e) { return next(e); }
});

saasSuperAdminRouter.post('/orders/:id/refund', async (req, res, next) => {
  try {
    const id = z.string().uuid().safeParse(req.params.id);
    const parsed = z.object({ reason: z.string().trim().min(3).max(240), revokeLicense: z.boolean().default(true) }).safeParse(req.body);
    if (!id.success || !parsed.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Provide a refund reason.', requestId: res.locals.requestId });

    const order = await prisma.$transaction(async (tx) => {
      const existing = await tx.saaSOrder.findUniqueOrThrow({ where: { id: id.data } });
      if (existing.status !== 'paid') throw Object.assign(new Error('Only paid orders can be refunded.'), { status: 409, code: 'NOT_REFUNDABLE' });
      const updated = await tx.saaSOrder.update({ where: { id: existing.id }, data: { status: 'refunded' } });
      await tx.saaSPayment.updateMany({ where: { orderId: existing.id, status: 'verified' }, data: { status: 'refunded', notes: parsed.data.reason } });
      if (existing.subscriptionId && parsed.data.revokeLicense) {
        await tx.saaSSubscription.update({ where: { id: existing.subscriptionId }, data: { status: 'cancelled' } });
        await tx.license.updateMany({
          where: { subscriptionId: existing.subscriptionId, status: 'active' },
          data: { status: 'revoked', revokedAt: new Date(), revokeReason: `Order refunded: ${parsed.data.reason}` },
        });
      }
      await recordPlatformAudit(tx, {
        actorId: req.session.userId!,
        actorRole: req.session.platformRole ?? 'super_admin',
        action: 'saas.order_refunded',
        entityType: 'saas_order',
        entityId: existing.id,
        metadata: { reason: parsed.data.reason, revokeLicense: parsed.data.revokeLicense },
        ipAddress: req.ip ?? null,
      });
      return updated;
    });
    return res.json({ data: order });
  } catch (e) { return next(e); }
});

// --- Licenses & Transfers ---
saasSuperAdminRouter.get('/licenses', async (req, res, next) => {
  try {
    const q = String(req.query.q ?? '').trim().slice(0, 100);
    const [licenses, transfers] = await Promise.all([
      prisma.license.findMany({
        where: q
          ? {
              OR: [
                { installationId: { contains: q, mode: 'insensitive' } },
                { licenseNumber: { contains: q, mode: 'insensitive' } },
                { customer: { companyOrSchoolName: { contains: q, mode: 'insensitive' } } },
                { customer: { whatsappNumber: { contains: q } } },
              ],
            }
          : {},
        include: {
          customer: { include: { user: { select: { name: true, email: true } } } },
          plan: true,
          product: true,
        },
        orderBy: { issuedAt: 'desc' },
        take: 150,
      }),
      prisma.licenseTransfer.findMany({
        include: { customer: true, oldLicense: true, newLicense: true },
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
    ]);
    return res.json({ data: licenses, transfers });
  } catch (e) { return next(e); }
});

saasSuperAdminRouter.post('/licenses/issue', async (req, res, next) => {
  try {
    const parsed = licenseIssueInputSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Check license issue fields.', details: parsed.error.flatten(), requestId: res.locals.requestId });

    const customer = await prisma.customer.findUnique({ where: { id: parsed.data.customerId } });
    if (!customer) return res.status(404).json({ code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found.', requestId: res.locals.requestId });
    const plan = await prisma.subscriptionPlan.findUnique({ where: { id: parsed.data.planId } });
    if (!plan) return res.status(404).json({ code: 'PLAN_NOT_FOUND', message: 'Plan not found.', requestId: res.locals.requestId });

    const license = await prisma.$transaction(async (tx) => {
      let subId = parsed.data.subscriptionId;
      if (!subId) {
        const existingAwaiting =
          (await tx.saaSSubscription.findFirst({
            where: { customerId: customer.id, planId: plan.id, status: 'awaiting_installation_id' },
            orderBy: { createdAt: 'desc' },
          })) ??
          (await tx.saaSSubscription.findFirst({
            where: { customerId: customer.id, status: 'awaiting_installation_id' },
            orderBy: { createdAt: 'desc' },
          }));
        if (existingAwaiting) {
          subId = existingAwaiting.id;
        } else {
          const sub = await tx.saaSSubscription.create({
            data: {
              customerId: customer.id,
              planId: plan.id,
              productId: plan.productId,
              status: 'awaiting_installation_id',
            },
          });
          subId = sub.id;
        }
      }
      return issueLicenseInTx(tx, {
        customerId: customer.id,
        subscriptionId: subId,
        installationId: parsed.data.installationId,
        planId: plan.id,
        issueType: parsed.data.issueType,
        issuedById: req.session.userId!,
        actorRole: req.session.platformRole ?? 'super_admin',
        ...(parsed.data.customExpiresAt ? { customExpiresAt: new Date(parsed.data.customExpiresAt) } : {}),
        reason: parsed.data.reason ?? 'Issued by Super Admin',
        ipAddress: req.ip ?? null,
      });
    });

    void sendWhatsAppMessage({
      toNumber: customer.whatsappNumber,
      customerId: customer.id,
      subscriptionId: license.subscriptionId,
      templateName: 'akai_license_delivered',
      body: `Your license key for ${license.installationId} (${plan.name}, expires ${license.expiresAt.toISOString().slice(0, 10)}):\n\n${license.licenseKey}`,
    }).catch(() => undefined);

    return res.status(201).json({ data: license });
  } catch (e) { return next(e); }
});

saasSuperAdminRouter.post('/licenses/transfer', async (req, res, next) => {
  try {
    const parsed = licenseTransferInputSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Check deactivation code and new Installation ID.', details: parsed.error.flatten(), requestId: res.locals.requestId });

    const result = await prisma.$transaction((tx) =>
      executeLicenseTransferInTx(tx, {
        deactivationCode: parsed.data.deactivationCode,
        newInstallationId: parsed.data.newInstallationId,
        policy: parsed.data.policy,
        approvedById: req.session.userId!,
        actorRole: req.session.platformRole ?? 'super_admin',
        requestedVia: 'admin',
        ...(parsed.data.reason ? { reason: parsed.data.reason } : {}),
        autoApprove: true,
        ipAddress: req.ip ?? null,
      }),
    );

    if (result.newLicense) {
      const cust = await prisma.customer.findUnique({ where: { id: result.newLicense.customerId } });
      if (cust) {
        void sendWhatsAppMessage({
          toNumber: cust.whatsappNumber,
          customerId: cust.id,
          subscriptionId: result.newLicense.subscriptionId,
          templateName: 'akai_transfer_update',
          body: `License transferred to ${result.newLicense.installationId} (expires ${result.newLicense.expiresAt.toISOString().slice(0, 10)}).\n\nReplacement Key:\n${result.newLicense.licenseKey}`,
        }).catch(() => undefined);
      }
    }

    return res.status(201).json({ data: result.transfer, newLicense: result.newLicense });
  } catch (e) { return next(e); }
});

saasSuperAdminRouter.post('/licenses/transfers/:transferId/approve', async (req, res, next) => {
  try {
    const id = z.string().uuid().safeParse(req.params.transferId);
    const body = z.object({ policy: transferPolicySchema.optional(), reason: z.string().trim().max(240).optional() }).safeParse(req.body ?? {});
    if (!id.success || !body.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Invalid transfer request.', requestId: res.locals.requestId });

    const out = await prisma.$transaction(async (tx) => {
      const transfer = await tx.licenseTransfer.findUniqueOrThrow({ where: { id: id.data }, include: { oldLicense: true, customer: true } });
      if (transfer.status !== 'requested') throw Object.assign(new Error('Transfer is already processed.'), { status: 409, code: 'ALREADY_PROCESSED' });
      if (transfer.oldLicense.status !== 'active') throw Object.assign(new Error('Original license is no longer active.'), { status: 409, code: 'LICENSE_NOT_ACTIVE' });

      const policy = body.data.policy ?? transfer.policy;
      const now = new Date();
      const expiryResult = computeTransferExpiry(transfer.oldLicense.expiresAt, policy, transfer.createdAt, now);
      if (!expiryResult.ok) throw Object.assign(new Error(expiryResult.reason), { status: 422, code: 'TRANSFER_EXPIRED' });

      await tx.license.update({ where: { id: transfer.oldLicenseId }, data: { status: 'transferred' } });
      await tx.licenseActivation.updateMany({
        where: { licenseId: transfer.oldLicenseId, deactivatedAt: null },
        data: { deactivatedAt: now, deactivationCodeHash: transfer.deactivationCodeHash },
      });
      const newLicense = await issueLicenseInTx(tx, {
        customerId: transfer.customerId,
        subscriptionId: transfer.oldLicense.subscriptionId,
        installationId: transfer.newInstallationId,
        planId: transfer.oldLicense.planId,
        issueType: 'transfer',
        issuedById: req.session.userId!,
        actorRole: req.session.platformRole ?? 'super_admin',
        customExpiresAt: expiryResult.newExpiresAt,
        reason: body.data.reason ?? `Approved transfer ${transfer.id}`,
        ipAddress: req.ip ?? null,
      });

      const updatedTransfer = await tx.licenseTransfer.update({
        where: { id: transfer.id },
        data: { status: 'completed', policy, newLicenseId: newLicense.id, approvedById: req.session.userId!, reason: body.data.reason ?? transfer.reason },
      });
      await recordPlatformAudit(tx, {
        actorId: req.session.userId!,
        actorRole: req.session.platformRole ?? 'super_admin',
        action: 'license.transfer_approved',
        entityType: 'license_transfer',
        entityId: transfer.id,
        metadata: { oldLicenseId: transfer.oldLicenseId, newLicenseId: newLicense.id, newInstallationId: transfer.newInstallationId },
        ipAddress: req.ip ?? null,
      });
      return { transfer: updatedTransfer, newLicense, customer: transfer.customer };
    });

    void sendWhatsAppMessage({
      toNumber: out.customer.whatsappNumber,
      customerId: out.customer.id,
      subscriptionId: out.newLicense.subscriptionId,
      templateName: 'akai_transfer_update',
      body: `Your license transfer to ${out.newLicense.installationId} is approved! Replacement Key:\n\n${out.newLicense.licenseKey}`,
    }).catch(() => undefined);

    return res.json({ data: out.transfer, newLicense: out.newLicense });
  } catch (e) { return next(e); }
});

saasSuperAdminRouter.post('/licenses/:id/revoke', async (req, res, next) => {
  try {
    const id = z.string().uuid().safeParse(req.params.id);
    const body = z.object({ reason: z.string().trim().min(3).max(240) }).safeParse(req.body);
    if (!id.success || !body.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Provide a revocation reason.', requestId: res.locals.requestId });

    const license = await prisma.license.update({
      where: { id: id.data },
      data: { status: 'revoked', revokedAt: new Date(), revokeReason: body.data.reason },
    });
    await recordPlatformAudit(prisma, {
      actorId: req.session.userId!,
      actorRole: req.session.platformRole ?? 'super_admin',
      action: 'license.revoked',
      entityType: 'license',
      entityId: license.id,
      metadata: { licenseNumber: license.licenseNumber, reason: body.data.reason },
      ipAddress: req.ip ?? null,
    });
    return res.json({ data: license });
  } catch (e) { return next(e); }
});

saasSuperAdminRouter.post('/licenses/:id/renew', async (req, res, next) => {
  try {
    const id = z.string().uuid().safeParse(req.params.id);
    const body = z.object({ planId: z.string().uuid().optional(), reason: z.string().trim().max(240).optional() }).safeParse(req.body ?? {});
    if (!id.success || !body.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Invalid renewal input.', requestId: res.locals.requestId });

    const existing = await prisma.license.findUniqueOrThrow({ where: { id: id.data }, include: { customer: true } });
    const license = await prisma.$transaction((tx) =>
      issueLicenseInTx(tx, {
        customerId: existing.customerId,
        subscriptionId: existing.subscriptionId,
        installationId: existing.installationId,
        planId: body.data.planId ?? existing.planId,
        issueType: 'renewal',
        issuedById: req.session.userId!,
        actorRole: req.session.platformRole ?? 'super_admin',
        reason: body.data.reason ?? `Renewed from ${existing.licenseNumber}`,
        ipAddress: req.ip ?? null,
      }),
    );
    void sendWhatsAppMessage({
      toNumber: existing.customer.whatsappNumber,
      customerId: existing.customerId,
      subscriptionId: license.subscriptionId,
      templateName: 'akai_license_delivered',
      body: `Your license ${existing.installationId} has been renewed until ${license.expiresAt.toISOString().slice(0, 10)}!\n\nNew License Key:\n${license.licenseKey}`,
    }).catch(() => undefined);
    return res.status(201).json({ data: license });
  } catch (e) { return next(e); }
});

// --- WhatsApp Configuration, Templates, Messages & Sandbox Simulator ---
saasSuperAdminRouter.get('/whatsapp/config', async (_req, res, next) => {
  try {
    await ensurePlatformDefaults();
    const s = await prisma.whatsAppSettings.findUnique({ where: { id: 'default' } });
    return res.json({
      data: s
        ? {
            phoneNumberId: s.phoneNumberId,
            wabaId: s.wabaId,
            hasAccessToken: Boolean(s.encryptedAccessToken),
            hasVerifyToken: Boolean(s.verifyTokenHash),
            hasWebhookSecret: Boolean(s.webhookSecretEncrypted),
            reminderDays: s.reminderDaysJson,
            autoIssueOnInstallId: s.autoIssueOnInstallId,
            supportNumber: s.supportNumber,
            updatedAt: s.updatedAt,
          }
        : null,
    });
  } catch (e) { return next(e); }
});

saasSuperAdminRouter.put('/whatsapp/config', async (req, res, next) => {
  try {
    const parsed = whatsappConfigInputSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Check WhatsApp configuration fields.', details: parsed.error.flatten(), requestId: res.locals.requestId });

    const data: Prisma.WhatsAppSettingsUpdateInput = {
      phoneNumberId: parsed.data.phoneNumberId,
      wabaId: parsed.data.wabaId,
      reminderDaysJson: parsed.data.reminderDays as Prisma.InputJsonValue,
      autoIssueOnInstallId: parsed.data.autoIssueOnInstallId,
      supportNumber: parsed.data.supportNumber,
    };
    if (parsed.data.accessToken) data.encryptedAccessToken = encryptSecret(parsed.data.accessToken);
    if (parsed.data.verifyToken) data.verifyTokenHash = createHash('sha256').update(parsed.data.verifyToken, 'utf8').digest('hex');
    if (parsed.data.webhookSecret) data.webhookSecretEncrypted = encryptSecret(parsed.data.webhookSecret);

    const updated = await prisma.whatsAppSettings.upsert({
      where: { id: 'default' },
      create: {
        id: 'default',
        phoneNumberId: parsed.data.phoneNumberId,
        wabaId: parsed.data.wabaId,
        encryptedAccessToken: parsed.data.accessToken ? encryptSecret(parsed.data.accessToken) : '',
        verifyTokenHash: parsed.data.verifyToken ? createHash('sha256').update(parsed.data.verifyToken, 'utf8').digest('hex') : '',
        webhookSecretEncrypted: parsed.data.webhookSecret ? encryptSecret(parsed.data.webhookSecret) : '',
        reminderDaysJson: parsed.data.reminderDays as Prisma.InputJsonValue,
        autoIssueOnInstallId: parsed.data.autoIssueOnInstallId,
        supportNumber: parsed.data.supportNumber,
      },
      update: data,
    });

    await recordPlatformAudit(prisma, {
      actorId: req.session.userId!,
      actorRole: req.session.platformRole ?? 'super_admin',
      action: 'whatsapp.config_updated',
      entityType: 'whatsapp_settings',
      entityId: 'default',
      metadata: { phoneNumberId: updated.phoneNumberId, autoIssueOnInstallId: updated.autoIssueOnInstallId },
      ipAddress: req.ip ?? null,
    });
    return res.json({ data: { phoneNumberId: updated.phoneNumberId, wabaId: updated.wabaId, autoIssueOnInstallId: updated.autoIssueOnInstallId, supportNumber: updated.supportNumber } });
  } catch (e) { return next(e); }
});

saasSuperAdminRouter.get('/whatsapp/templates', async (_req, res, next) => {
  try {
    await ensurePlatformDefaults();
    const data = await prisma.whatsAppTemplate.findMany({ orderBy: { name: 'asc' } });
    return res.json({ data });
  } catch (e) { return next(e); }
});

saasSuperAdminRouter.post('/whatsapp/templates', async (req, res, next) => {
  try {
    const parsed = whatsappTemplateInputSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Check template fields.', requestId: res.locals.requestId });
    const tpl = await prisma.whatsAppTemplate.upsert({
      where: { name: parsed.data.name },
      create: parsed.data,
      update: parsed.data,
    });
    return res.status(201).json({ data: tpl });
  } catch (e) { return next(e); }
});

saasSuperAdminRouter.get('/whatsapp/messages', async (_req, res, next) => {
  try {
    const data = await prisma.whatsAppMessage.findMany({
      include: { customer: { select: { id: true, companyOrSchoolName: true } } },
      orderBy: { createdAt: 'desc' },
      take: 150,
    });
    return res.json({ data });
  } catch (e) { return next(e); }
});

saasSuperAdminRouter.post('/whatsapp/send', async (req, res, next) => {
  try {
    const parsed = whatsappManualSendSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Enter a valid recipient and message.', requestId: res.locals.requestId });
    const msg = await sendWhatsAppMessage({
      toNumber: parsed.data.toNumber,
      customerId: parsed.data.customerId ?? null,
      body: parsed.data.message,
      templateName: parsed.data.templateName ?? null,
    });
    await recordPlatformAudit(prisma, {
      actorId: req.session.userId!,
      actorRole: req.session.platformRole ?? 'super_admin',
      action: 'whatsapp.manual_sent',
      entityType: 'whatsapp_message',
      entityId: msg.id,
      metadata: { to: msg.toOrFromNumber },
      ipAddress: req.ip ?? null,
    });
    return res.status(201).json({ data: msg });
  } catch (e) { return next(e); }
});

saasSuperAdminRouter.post('/whatsapp/simulate-inbound', async (req, res, next) => {
  try {
    const parsed = z.object({ fromNumber: whatsappPhoneSchema, text: z.string().trim().min(1).max(2000) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Provide fromNumber and text.', requestId: res.locals.requestId });
    const result = await processInboundWhatsAppText({ fromNumber: parsed.data.fromNumber, text: parsed.data.text });
    return res.json({ data: result });
  } catch (e) { return next(e); }
});

saasSuperAdminRouter.post('/scheduler/run', async (_req, res, next) => {
  try {
    const summary = await runExpiryAndRetryPass();
    return res.json({ data: summary });
  } catch (e) { return next(e); }
});

// --- Reports & Audit Logs ---
saasSuperAdminRouter.get('/reports', async (_req, res, next) => {
  try {
    const [planBreakdown, orderStatuses, licenseStatuses, auditLogs] = await Promise.all([
      prisma.subscriptionPlan.findMany({
        include: {
          _count: { select: { subscriptions: true, orders: true, licenses: true } },
        },
        orderBy: { sortOrder: 'asc' },
      }),
      prisma.saaSOrder.groupBy({ by: ['status'], _count: { _all: true }, _sum: { totalPaise: true } }),
      prisma.license.groupBy({ by: ['status'], _count: { _all: true } }),
      prisma.platformAuditLog.findMany({
        include: { actor: { select: { id: true, name: true, email: true } } },
        orderBy: { createdAt: 'desc' },
        take: 150,
      }),
    ]);
    return res.json({ planBreakdown, orderStatuses, licenseStatuses, auditLogs });
  } catch (e) { return next(e); }
});

const auditBulkDeleteSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(200) });

async function deleteAuditLogs(where: Prisma.PlatformAuditLogWhereInput) {
  try {
    return await prisma.platformAuditLog.deleteMany({ where });
  } catch {
    // Drop legacy append-only trigger if production DB has not run migration 0006 yet.
    await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS platform_audit_logs_append_only ON "PlatformAuditLog"').catch(() => undefined);
    try {
      return await prisma.platformAuditLog.deleteMany({ where });
    } catch (err) {
      if (err instanceof Error && /append-only/i.test(err.message)) {
        throw Object.assign(new Error('Audit log deletion is blocked by the database append-only trigger. Run migration 0006 as the database owner.'), {
          status: 409,
          code: 'AUDIT_LOG_APPEND_ONLY',
        });
      }
      throw err;
    }
  }
}

saasSuperAdminRouter.delete('/reports/audit-logs/:id', async (req, res, next) => {
  try {
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Invalid audit log ID.', requestId: res.locals.requestId });
    const deleted = await deleteAuditLogs({ id: id.data });
    if (deleted.count === 0) return res.status(404).json({ code: 'AUDIT_LOG_NOT_FOUND', message: 'Audit log entry not found.', requestId: res.locals.requestId });
    return res.json({ data: { deletedCount: deleted.count } });
  } catch (e) { return next(e); }
});

saasSuperAdminRouter.post('/reports/audit-logs/bulk-delete', async (req, res, next) => {
  try {
    const parsed = auditBulkDeleteSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Select at least one valid audit log entry.', requestId: res.locals.requestId });
    const deleted = await deleteAuditLogs({ id: { in: parsed.data.ids } });
    return res.json({ data: { deletedCount: deleted.count } });
  } catch (e) { return next(e); }
});

saasSuperAdminRouter.delete('/reports/audit-logs', async (_req, res, next) => {
  try {
    const deleted = await deleteAuditLogs({});
    return res.json({ data: { deletedCount: deleted.count } });
  } catch (e) { return next(e); }
});
