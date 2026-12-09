import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import {
  calculateOrderTotals,
  installationIdSchema,
  licenseTransferInputSchema,
  utrSubmissionSchema,
  whatsappPhoneSchema,
} from '@akai/contracts';
import { prisma } from '../db.js';
import { requireAuth, requireCustomer } from '../authz.js';
import { recordPlatformAudit } from '../saas/audit.js';
import { executeLicenseTransferInTx, issueLicenseInTx } from '../saas/license-service.js';
import { buildUpiPaymentUri, buildWhatsAppDeepLink, findReusablePendingOrder, makeOrderNumber } from '../saas/upi-billing.js';
import { sendWhatsAppMessage } from '../saas/whatsapp-service.js';

export const saasCustomerRouter = Router();
saasCustomerRouter.use(requireAuth, requireCustomer);

saasCustomerRouter.get('/overview', async (_req, res, next) => {
  try {
    const customerId = res.locals.customerId as string;
    const [customer, subscriptions, orders, licenses, transfers, billing] = await Promise.all([
      prisma.customer.findUniqueOrThrow({
        where: { id: customerId },
        include: { user: { select: { id: true, name: true, email: true } } },
      }),
      prisma.saaSSubscription.findMany({
        where: { customerId },
        include: { plan: true, product: true },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.saaSOrder.findMany({
        where: { customerId },
        include: { plan: true, payments: true, invoice: true },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
      prisma.license.findMany({
        where: { customerId },
        include: { plan: true, product: true, activations: { orderBy: { activatedAt: 'desc' }, take: 5 } },
        orderBy: { issuedAt: 'desc' },
        take: 50,
      }),
      prisma.licenseTransfer.findMany({
        where: { customerId },
        orderBy: { createdAt: 'desc' },
        take: 25,
      }),
      prisma.billingPaymentConfig.findUnique({ where: { id: 'default' } }),
    ]);

    return res.json({
      customer,
      subscriptions,
      orders: orders.map((order) => ({
        ...order,
        upiUri: billing ? buildUpiPaymentUri({ upiVpa: billing.upiVpa, upiPayeeName: billing.upiPayeeName, amountPaise: order.totalPaise, orderNumber: order.orderNumber }) : null,
      })),
      licenses,
      transfers,
      paymentInfo: billing,
    });
  } catch (e) { return next(e); }
});

saasCustomerRouter.patch('/profile', async (req, res, next) => {
  try {
    const customerId = res.locals.customerId as string;
    const parsed = z.object({
      name: z.string().trim().min(2).max(160).optional(),
      companyOrSchoolName: z.string().trim().min(2).max(160).optional(),
      whatsappNumber: whatsappPhoneSchema.optional(),
      gstin: z.string().trim().toUpperCase().max(20).optional(),
      billingAddress: z.string().trim().max(400).optional(),
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Check your profile details.', details: parsed.error.flatten(), requestId: res.locals.requestId });

    const updated = await prisma.$transaction(async (tx) => {
      if (parsed.data.name) {
        await tx.user.update({ where: { id: req.session.userId! }, data: { name: parsed.data.name } });
      }
      const customer = await tx.customer.update({
        where: { id: customerId },
        data: {
          ...(parsed.data.companyOrSchoolName ? { companyOrSchoolName: parsed.data.companyOrSchoolName } : {}),
          ...(parsed.data.whatsappNumber ? { whatsappNumber: parsed.data.whatsappNumber } : {}),
          ...(parsed.data.gstin !== undefined ? { gstin: parsed.data.gstin || null } : {}),
          ...(parsed.data.billingAddress !== undefined ? { billingAddress: parsed.data.billingAddress || null } : {}),
        },
        include: { user: { select: { id: true, name: true, email: true } } },
      });
      await recordPlatformAudit(tx, {
        actorId: req.session.userId!,
        actorRole: 'customer',
        action: 'customer.profile_updated',
        entityType: 'customer',
        entityId: customer.id,
        ipAddress: req.ip ?? null,
      });
      return customer;
    });
    return res.json({ data: updated });
  } catch (e) { return next(e); }
});

saasCustomerRouter.post('/orders/:orderId/submit-utr', async (req, res, next) => {
  try {
    const customerId = res.locals.customerId as string;
    const orderId = z.string().uuid().safeParse(req.params.orderId);
    const parsed = utrSubmissionSchema.safeParse(req.body);
    if (!orderId.success || !parsed.success) {
      return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Enter a valid order and UTR / reference.', requestId: res.locals.requestId });
    }

    const order = await prisma.saaSOrder.findFirst({
      where: { id: orderId.data, customerId },
      include: { customer: true, plan: true },
    });
    if (!order) return res.status(404).json({ code: 'ORDER_NOT_FOUND', message: 'Order not found.', requestId: res.locals.requestId });
    if (order.status === 'paid' || order.status === 'cancelled' || order.status === 'refunded') {
      return res.status(409).json({ code: 'ORDER_CLOSED', message: `Order is already ${order.status}.`, requestId: res.locals.requestId });
    }

    const payment = await prisma.$transaction(async (tx) => {
      const createdPayment = await tx.saaSPayment.create({
        data: {
          orderId: order.id,
          provider: 'upi_direct',
          method: parsed.data.method,
          amountPaise: order.totalPaise,
          status: 'submitted',
          utrOrReference: parsed.data.utrOrReference,
          payerUpiId: parsed.data.payerUpiId ?? null,
          notes: parsed.data.notes ?? null,
        },
      });
      if (parsed.data.installationId && order.subscriptionId) {
        await tx.saaSSubscription.update({
          where: { id: order.subscriptionId },
          data: { pendingInstallId: parsed.data.installationId },
        });
      }
      return createdPayment;
    });

    await recordPlatformAudit(prisma, {
      actorId: req.session.userId!,
      actorRole: 'customer',
      action: 'saas.utr_submitted',
      entityType: 'saas_payment',
      entityId: payment.id,
      metadata: { orderNumber: order.orderNumber, utrOrReference: parsed.data.utrOrReference },
      ipAddress: req.ip ?? null,
    });

    const billing = await prisma.billingPaymentConfig.findUnique({ where: { id: 'default' } });
    const waText = `Payment submitted for Order ${order.orderNumber} (${order.plan.name}) - ₹${(order.totalPaise / 100).toFixed(2)}\nUTR/Ref: ${parsed.data.utrOrReference}\nCompany: ${order.customer.companyOrSchoolName}`;

    return res.status(201).json({
      data: payment,
      whatsappLink: billing ? buildWhatsAppDeepLink(billing.whatsappSupportNumber, waText) : null,
    });
  } catch (e) { return next(e); }
});

saasCustomerRouter.get('/invoices/:invoiceId', async (req, res, next) => {
  try {
    const customerId = res.locals.customerId as string;
    const invoiceId = z.string().uuid().safeParse(req.params.invoiceId);
    if (!invoiceId.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Invalid invoice ID.', requestId: res.locals.requestId });

    const invoice = await prisma.saaSInvoice.findFirst({
      where: { id: invoiceId.data, customerId },
      include: {
        order: { include: { plan: true, payments: { where: { status: 'verified' } } } },
        customer: { include: { user: { select: { name: true, email: true } } } },
      },
    });
    if (!invoice) return res.status(404).json({ code: 'INVOICE_NOT_FOUND', message: 'Invoice not found.', requestId: res.locals.requestId });
    const billing = await prisma.billingPaymentConfig.findUnique({ where: { id: 'default' } });
    return res.json({ data: invoice, seller: billing });
  } catch (e) { return next(e); }
});

saasCustomerRouter.post('/subscriptions/:subscriptionId/installation-id', async (req, res, next) => {
  try {
    const customerId = res.locals.customerId as string;
    const subId = z.string().uuid().safeParse(req.params.subscriptionId);
    const body = z.object({ installationId: installationIdSchema }).safeParse(req.body);
    if (!subId.success || !body.success) {
      return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Enter a valid Installation ID (e.g. AKAI-INST-1234-ABCD-5678).', requestId: res.locals.requestId });
    }

    const sub = await prisma.saaSSubscription.findFirst({
      where: { id: subId.data, customerId },
      include: { customer: true, plan: true },
    });
    if (!sub) return res.status(404).json({ code: 'SUBSCRIPTION_NOT_FOUND', message: 'Subscription not found.', requestId: res.locals.requestId });

    if (sub.status === 'pending_payment') {
      const updated = await prisma.saaSSubscription.update({
        where: { id: sub.id },
        data: { pendingInstallId: body.data.installationId },
      });
      return res.json({ subscription: updated, issuedLicense: null, message: 'Installation ID saved. Your license will issue automatically once payment is confirmed.' });
    }

    if (sub.status !== 'awaiting_installation_id') {
      return res.status(409).json({ code: 'SUBSCRIPTION_NOT_AWAITING_ID', message: `Subscription status is ${sub.status}. Use Transfer to move to a new Installation ID.`, requestId: res.locals.requestId });
    }

    const license = await prisma.$transaction((tx) =>
      issueLicenseInTx(tx, {
        customerId,
        subscriptionId: sub.id,
        installationId: body.data.installationId,
        planId: sub.planId,
        issueType: 'initial',
        issuedById: req.session.userId!,
        actorRole: 'customer',
        reason: 'Installation ID submitted from Customer Portal',
        ipAddress: req.ip ?? null,
      }),
    );

    void sendWhatsAppMessage({
      toNumber: sub.customer.whatsappNumber,
      customerId,
      subscriptionId: sub.id,
      templateName: 'akai_license_delivered',
      body: `License Activated!\nPlan: ${sub.plan.name}\nInstallation ID: ${license.installationId}\nLicense No: ${license.licenseNumber}\nExpires: ${license.expiresAt.toISOString().slice(0, 10)}\n\nLicense Key:\n${license.licenseKey}`,
    }).catch(() => undefined);

    return res.status(201).json({ issuedLicense: license });
  } catch (e) { return next(e); }
});

saasCustomerRouter.post('/subscriptions/:subscriptionId/renew', async (req, res, next) => {
  try {
    const customerId = res.locals.customerId as string;
    const subId = z.string().uuid().safeParse(req.params.subscriptionId);
    const body = z.object({ planId: z.string().uuid().optional(), orderType: z.enum(['renewal', 'upgrade', 'downgrade']).default('renewal') }).safeParse(req.body);
    if (!subId.success || !body.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Check renewal parameters.', requestId: res.locals.requestId });

    const idempotencyKey = req.get('Idempotency-Key') || crypto.randomUUID();
    const sub = await prisma.saaSSubscription.findFirst({
      where: { id: subId.data, customerId },
      include: { customer: true, plan: true },
    });
    if (!sub) return res.status(404).json({ code: 'SUBSCRIPTION_NOT_FOUND', message: 'Subscription not found.', requestId: res.locals.requestId });

    const targetPlanId = body.data.planId ?? sub.planId;
    const plan = await prisma.subscriptionPlan.findFirst({ where: { id: targetPlanId, isActive: true } });
    if (!plan) return res.status(404).json({ code: 'PLAN_NOT_FOUND', message: 'Target plan unavailable.', requestId: res.locals.requestId });

    const reusableOrder = await findReusablePendingOrder({
      customerId,
      planId: plan.id,
      orderType: body.data.orderType,
      subscriptionId: sub.id,
    });
    if (reusableOrder) {
      const billing = await prisma.billingPaymentConfig.findUnique({ where: { id: 'default' } });
      const upiUri = billing ? buildUpiPaymentUri({ upiVpa: billing.upiVpa, upiPayeeName: billing.upiPayeeName, amountPaise: reusableOrder.totalPaise, orderNumber: reusableOrder.orderNumber }) : '';
      return res.json({
        data: reusableOrder,
        paymentInstructions: billing
          ? {
              ...billing,
              upiUri,
              whatsappLink: buildWhatsAppDeepLink(billing.whatsappSupportNumber, `Renewal Order ${reusableOrder.orderNumber} for ${plan.name} (₹${(reusableOrder.totalPaise / 100).toFixed(2)})`),
            }
          : null,
        replay: true,
      });
    }

    const totals = calculateOrderTotals(plan.pricePaise, plan.gstRateBps);
    const activeLicense = await prisma.license.findFirst({ where: { subscriptionId: sub.id, status: { in: ['active', 'expired'] } }, orderBy: { issuedAt: 'desc' } });

    const order = await prisma.$transaction(async (tx) => {
      if (activeLicense && !sub.pendingInstallId) {
        await tx.saaSSubscription.update({ where: { id: sub.id }, data: { pendingInstallId: activeLicense.installationId } });
      }
      const created = await tx.saaSOrder.create({
        data: {
          orderNumber: makeOrderNumber(),
          customerId,
          subscriptionId: sub.id,
          planId: plan.id,
          orderType: body.data.orderType,
          subtotalPaise: totals.subtotalPaise,
          discountPaise: 0,
          gstPaise: totals.gstPaise,
          totalPaise: totals.totalPaise,
          currency: plan.currency,
          status: 'payment_pending',
          whatsappNumber: sub.customer.whatsappNumber,
          idempotencyKey,
        },
        include: { plan: true },
      });
      await recordPlatformAudit(tx, {
        actorId: req.session.userId!,
        actorRole: 'customer',
        action: `saas.${body.data.orderType}_ordered`,
        entityType: 'saas_order',
        entityId: created.id,
        metadata: { orderNumber: created.orderNumber, planCode: plan.code },
        ipAddress: req.ip ?? null,
      });
      return created;
    });

    const billing = await prisma.billingPaymentConfig.findUnique({ where: { id: 'default' } });
    const upiUri = billing ? buildUpiPaymentUri({ upiVpa: billing.upiVpa, upiPayeeName: billing.upiPayeeName, amountPaise: order.totalPaise, orderNumber: order.orderNumber }) : '';
    return res.status(201).json({
      data: order,
      paymentInstructions: billing
        ? {
            ...billing,
            upiUri,
            whatsappLink: buildWhatsAppDeepLink(billing.whatsappSupportNumber, `Renewal Order ${order.orderNumber} for ${plan.name} (₹${(order.totalPaise / 100).toFixed(2)})`),
          }
        : null,
    });
  } catch (e) { return next(e); }
});

saasCustomerRouter.post('/licenses/transfer-request', async (req, res, next) => {
  try {
    const customerId = res.locals.customerId as string;
    const parsed = licenseTransferInputSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Provide a valid deactivation code and new Installation ID.', details: parsed.error.flatten(), requestId: res.locals.requestId });

    const { transfer } = await prisma.$transaction((tx) =>
      executeLicenseTransferInTx(tx, {
        deactivationCode: parsed.data.deactivationCode,
        newInstallationId: parsed.data.newInstallationId,
        policy: parsed.data.policy,
        customerId,
        approvedById: req.session.userId!,
        actorRole: 'customer',
        requestedVia: 'portal',
        ...(parsed.data.reason ? { reason: parsed.data.reason } : {}),
        autoApprove: false,
        ipAddress: req.ip ?? null,
      }),
    );

    return res.status(201).json({ data: transfer, message: 'Transfer request submitted for admin approval.' });
  } catch (e) { return next(e); }
});

saasCustomerRouter.post('/school/launch', async (req, res, next) => {
  try {
    const customerId = res.locals.customerId as string;
    const userId = req.session.userId!;
    const now = new Date();
    const [customer, activeLicense] = await Promise.all([
      prisma.customer.findUniqueOrThrow({
        where: { id: customerId },
        include: { linkedSchool: { select: { id: true, name: true, status: true } } },
      }),
      prisma.license.findFirst({
        where: { customerId, status: 'active', expiresAt: { gt: now } },
        orderBy: { expiresAt: 'desc' },
        select: { id: true },
      }),
    ]);

    if (!activeLicense) {
      return res.status(403).json({ code: 'LICENSE_REQUIRED', message: 'An active license is required to open the School Dashboard.', requestId: res.locals.requestId });
    }
    if (customer.linkedSchool && customer.linkedSchool.status !== 'active') {
      return res.status(403).json({ code: 'SCHOOL_INACTIVE', message: 'Your school workspace is not active.', requestId: res.locals.requestId });
    }

    const school = await prisma.$transaction(async (tx) => {
      if (customer.linkedSchool) {
        const existing = await tx.schoolMembership.findFirst({
          where: { schoolId: customer.linkedSchool.id, userId },
          select: { id: true, active: true, role: true },
        });
        if (!existing) {
          await tx.schoolMembership.create({ data: { schoolId: customer.linkedSchool.id, userId, role: 'school_admin', active: true } });
        } else if (!existing.active) {
          await tx.schoolMembership.update({ where: { id: existing.id }, data: { active: true } });
        }
        return { id: customer.linkedSchool.id, name: customer.linkedSchool.name, role: existing?.role ?? 'school_admin' };
      }

      const baseSlug = customer.companyOrSchoolName.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'school';
      const created = await tx.school.create({
        data: { name: customer.companyOrSchoolName, slug: `${baseSlug}-${customer.id.slice(0, 8)}` },
        select: { id: true, name: true },
      });
      await tx.schoolMembership.create({ data: { schoolId: created.id, userId, role: 'school_admin', active: true } });
      await tx.customer.update({ where: { id: customer.id }, data: { linkedSchoolId: created.id } });
      await recordPlatformAudit(tx, {
        actorId: userId,
        actorRole: 'customer',
        action: 'customer.school_provisioned',
        entityType: 'school',
        entityId: created.id,
        metadata: { customerId: customer.id, schoolName: created.name },
        ipAddress: req.ip ?? null,
      });
      return { id: created.id, name: created.name, role: 'school_admin' };
    });

    req.session.activeSchoolId = school.id;
    req.session.role = school.role as 'school_admin';
    req.session.csrfToken = randomBytes(32).toString('base64url');
    return res.json({ activeSchoolId: school.id, school, csrfToken: req.session.csrfToken });
  } catch (e) { return next(e); }
});

saasCustomerRouter.post('/school/exit', (req, res) => {
  delete req.session.activeSchoolId;
  delete req.session.role;
  req.session.csrfToken = randomBytes(32).toString('base64url');
  return res.json({ activeSchoolId: null, csrfToken: req.session.csrfToken });
});
