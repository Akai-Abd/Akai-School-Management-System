import { randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../db.js';
import { recordPlatformAudit } from './audit.js';
import { issueLicenseInTx } from './license-service.js';

export function buildUpiPaymentUri(params: {
  upiVpa: string;
  upiPayeeName: string;
  amountPaise: number;
  orderNumber: string;
}): string {
  const rupees = (params.amountPaise / 100).toFixed(2);
  const q = new URLSearchParams({
    pa: params.upiVpa,
    pn: params.upiPayeeName,
    am: rupees,
    cu: 'INR',
    tn: `Order ${params.orderNumber}`,
  });
  return `upi://pay?${q.toString()}`;
}

export function buildWhatsAppDeepLink(phone: string, text: string): string {
  const digits = phone.replace(/[^0-9]/g, '');
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

export function makeOrderNumber(now = new Date()): string {
  const ym = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  return `ORD-${ym}-${randomBytes(3).toString('hex').toUpperCase()}`;
}

export function makeInvoiceNumber(now = new Date()): string {
  const ym = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  return `SINV-${ym}-${randomBytes(3).toString('hex').toUpperCase()}`;
}

export async function findReusablePendingOrder(params: {
  customerId: string;
  planId: string;
  orderType: 'new' | 'renewal' | 'upgrade' | 'downgrade';
  subscriptionId?: string | null;
  couponId?: string | null;
  installationId?: string | null;
}) {
  const existing = await prisma.saaSOrder.findFirst({
    where: {
      customerId: params.customerId,
      planId: params.planId,
      orderType: params.orderType,
      status: 'payment_pending',
      ...(params.subscriptionId ? { subscriptionId: params.subscriptionId } : {}),
      ...(params.couponId !== undefined ? { couponId: params.couponId } : {}),
      payments: { none: { status: 'verified' } },
    },
    include: { plan: true },
    orderBy: { createdAt: 'desc' },
  });
  if (!existing) return null;
  if (params.installationId && existing.subscriptionId) {
    await prisma.saaSSubscription.update({
      where: { id: existing.subscriptionId },
      data: { pendingInstallId: params.installationId },
    });
  }
  return existing;
}

export async function confirmSaaSOrderPayment(params: {
  orderId: string;
  utrOrReference: string;
  method: 'upi' | 'qr' | 'bank_transfer' | 'cash';
  actorId: string;
  actorRole: string;
  reason: string;
  autoIssueIfInstallationPresent: boolean;
  installationId?: string | null;
  ipAddress?: string | null;
}) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`saas_order:${params.orderId}`}, 0))`;

    const order = await tx.saaSOrder.findUnique({
      where: { id: params.orderId },
      include: {
        customer: { include: { user: { select: { name: true, email: true } } } },
        plan: true,
        subscription: true,
        payments: true,
        invoice: true,
      },
    });
    if (!order) throw Object.assign(new Error('Order not found.'), { status: 404, code: 'ORDER_NOT_FOUND' });

    if (order.status === 'paid') {
      return { order, invoice: order.invoice, issuedLicense: null, replay: true };
    }
    if (order.status === 'cancelled' || order.status === 'refunded') {
      throw Object.assign(new Error(`Cannot confirm payment for a ${order.status} order.`), { status: 409, code: 'ORDER_NOT_PAYABLE' });
    }

    const utr = params.utrOrReference.trim();
    const existingVerifiedUtr = await tx.saaSPayment.findFirst({
      where: { utrOrReference: utr, status: 'verified', orderId: { not: order.id } },
    });
    if (existingVerifiedUtr) {
      throw Object.assign(new Error('This UTR / reference is already verified on another order.'), { status: 409, code: 'DUPLICATE_UTR' });
    }

    const now = new Date();
    const matchingSubmitted = order.payments.find((p) => p.status === 'submitted' && p.utrOrReference === utr)
      ?? order.payments.find((p) => p.status === 'submitted');

    if (matchingSubmitted) {
      await tx.saaSPayment.update({
        where: { id: matchingSubmitted.id },
        data: {
          status: 'verified',
          utrOrReference: utr,
          method: params.method,
          verifiedById: params.actorId,
          verifiedAt: now,
          notes: params.reason,
        },
      });
    } else {
      await tx.saaSPayment.create({
        data: {
          orderId: order.id,
          provider: 'upi_direct',
          method: params.method,
          amountPaise: order.totalPaise,
          status: 'verified',
          utrOrReference: utr,
          verifiedById: params.actorId,
          verifiedAt: now,
          notes: params.reason,
        },
      });
    }

    if (order.couponId) {
      await tx.coupon.update({
        where: { id: order.couponId },
        data: { redeemedCount: { increment: 1 } },
      });
    }

    const updatedOrder = await tx.saaSOrder.update({
      where: { id: order.id },
      data: { status: 'paid' },
    });

    const invoice = order.invoice ?? await tx.saaSInvoice.create({
      data: {
        invoiceNumber: makeInvoiceNumber(now),
        orderId: order.id,
        customerId: order.customerId,
        subtotalPaise: order.subtotalPaise,
        discountPaise: order.discountPaise,
        gstPaise: order.gstPaise,
        totalPaise: order.totalPaise,
        issuedAt: now,
        metadata: {
          orderNumber: order.orderNumber,
          planName: order.plan.name,
          planCode: order.plan.code,
          utrOrReference: utr,
          companyOrSchoolName: order.customer.companyOrSchoolName,
          gstin: order.customer.gstin ?? null,
        } as Prisma.InputJsonValue,
      },
    });

    let subscription = order.subscription;
    if (!subscription) {
      subscription = await tx.saaSSubscription.create({
        data: {
          customerId: order.customerId,
          planId: order.planId,
          productId: order.plan.productId,
          status: 'awaiting_installation_id',
          pendingInstallId: params.installationId ?? null,
        },
      });
      await tx.saaSOrder.update({ where: { id: order.id }, data: { subscriptionId: subscription.id } });
    } else if (subscription.status === 'pending_payment' || !subscription.pendingInstallId || params.installationId) {
      subscription = await tx.saaSSubscription.update({
        where: { id: subscription.id },
        data: {
          status: subscription.status === 'pending_payment' || !subscription.pendingInstallId ? 'awaiting_installation_id' : subscription.status,
          planId: order.planId,
          ...(params.installationId ? { pendingInstallId: params.installationId } : {}),
        },
      });
    }

    let targetInstallId = params.installationId ?? subscription.pendingInstallId;
    if (!targetInstallId && order.orderType !== 'new') {
      const priorLicense = await tx.license.findFirst({
        where: { subscriptionId: subscription.id, status: { in: ['active', 'expired'] } },
        orderBy: { issuedAt: 'desc' },
        select: { installationId: true },
      });
      targetInstallId = priorLicense?.installationId ?? null;
    }

    let issuedLicense = null;
    if (params.autoIssueIfInstallationPresent && targetInstallId) {
      issuedLicense = await issueLicenseInTx(tx, {
        customerId: order.customerId,
        subscriptionId: subscription.id,
        installationId: targetInstallId,
        planId: order.planId,
        issueType: order.orderType === 'new' ? 'initial' : 'renewal',
        issuedById: params.actorId,
        actorRole: params.actorRole,
        reason: `Auto-issued on payment confirmation (${utr})`,
        ipAddress: params.ipAddress ?? null,
      });
    }

    await recordPlatformAudit(tx, {
      actorId: params.actorId,
      actorRole: params.actorRole,
      action: 'saas.payment_confirmed',
      entityType: 'saas_order',
      entityId: order.id,
      metadata: {
        orderNumber: order.orderNumber,
        utrOrReference: utr,
        totalPaise: order.totalPaise,
        reason: params.reason,
        issuedLicenseId: issuedLicense?.id ?? null,
      },
      ipAddress: params.ipAddress ?? null,
    });

    return {
      order: updatedOrder,
      subscription,
      customer: order.customer,
      plan: order.plan,
      invoice,
      issuedLicense,
      replay: false,
    };
  });
}
