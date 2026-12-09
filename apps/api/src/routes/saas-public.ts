import { Router } from 'express';
import argon2 from 'argon2';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import {
  calculateOrderTotals,
  customerRegisterSchema,
  saasOrderCreateSchema,
} from '@akai/contracts';
import { prisma } from '../db.js';
import { establishSession } from './session.js';
import { getPublicLicenseKeys } from '../saas/license-crypto.js';
import { ensurePlatformDefaults } from '../saas/platform-seed.js';
import { buildUpiPaymentUri, buildWhatsAppDeepLink, findReusablePendingOrder, makeOrderNumber } from '../saas/upi-billing.js';
import {
  processInboundWhatsAppText,
  sendWhatsAppMessage,
  updateWhatsAppMessageStatus,
  verifyMetaWebhookSignature,
} from '../saas/whatsapp-service.js';
import { decryptSecret } from '../saas/crypto-secrets.js';
import { createHash } from 'node:crypto';
import { recordPlatformAudit } from '../saas/audit.js';
import { env } from '../env.js';

export const saasPublicRouter = Router();

const publicLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 60, standardHeaders: 'draft-7', legacyHeaders: false });

saasPublicRouter.get('/license-public-keys', (_req, res) => {
  return res.json(getPublicLicenseKeys());
});

saasPublicRouter.get('/plans', async (_req, res, next) => {
  try {
    await ensurePlatformDefaults();
    const [products, plans, billing] = await Promise.all([
      prisma.product.findMany({ where: { active: true }, orderBy: { code: 'asc' } }),
      prisma.subscriptionPlan.findMany({
        where: { isActive: true, isPublic: true },
        include: { product: { select: { id: true, code: true, name: true, installPrefix: true } } },
        orderBy: [{ sortOrder: 'asc' }, { pricePaise: 'asc' }],
      }),
      prisma.billingPaymentConfig.findUnique({ where: { id: 'default' } }),
    ]);
    return res.json({
      products,
      plans,
      paymentInfo: billing
        ? {
            upiVpa: billing.upiVpa,
            upiPayeeName: billing.upiPayeeName,
            whatsappSupportNumber: billing.whatsappSupportNumber,
            paymentNote: billing.paymentNote,
          }
        : null,
    });
  } catch (e) { return next(e); }
});

saasPublicRouter.post('/coupons/validate', publicLimiter, async (req, res, next) => {
  try {
    const parsed = z.object({ planId: z.string().uuid(), code: z.string().trim().toUpperCase().min(1).max(40) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Enter a valid plan and coupon code.', requestId: res.locals.requestId });

    const [plan, coupon] = await Promise.all([
      prisma.subscriptionPlan.findFirst({ where: { id: parsed.data.planId, isActive: true } }),
      prisma.coupon.findUnique({ where: { code: parsed.data.code } }),
    ]);
    if (!plan) return res.status(404).json({ code: 'PLAN_NOT_FOUND', message: 'Plan not found.', requestId: res.locals.requestId });

    const now = new Date();
    const applicableIds = Array.isArray(coupon?.applicablePlanIds) ? coupon!.applicablePlanIds.map(String) : [];
    const valid =
      coupon &&
      coupon.active &&
      (!coupon.validFrom || coupon.validFrom <= now) &&
      (!coupon.validUntil || coupon.validUntil >= now) &&
      (!coupon.maxRedemptions || coupon.redeemedCount < coupon.maxRedemptions) &&
      (applicableIds.length === 0 || applicableIds.includes(plan.id));

    if (!valid) {
      return res.status(400).json({ code: 'COUPON_INVALID', message: 'This coupon code is invalid or expired.', requestId: res.locals.requestId });
    }

    const totals = calculateOrderTotals(plan.pricePaise, plan.gstRateBps, {
      discountType: coupon.discountType,
      discountValue: coupon.discountValue,
    });
    return res.json({ coupon: { id: coupon.id, code: coupon.code, discountType: coupon.discountType, discountValue: coupon.discountValue }, totals });
  } catch (e) { return next(e); }
});

saasPublicRouter.post('/register', publicLimiter, async (req, res, next) => {
  try {
    const parsed = customerRegisterSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Check your registration details (8+ char password and valid WhatsApp number).', details: parsed.error.flatten(), requestId: res.locals.requestId });
    }

    const [existingEmail, existingWa] = await Promise.all([
      prisma.user.findUnique({ where: { email: parsed.data.email }, select: { id: true } }),
      prisma.customer.findUnique({ where: { whatsappNumber: parsed.data.whatsappNumber }, select: { id: true } }),
    ]);
    if (existingEmail) return res.status(409).json({ code: 'EMAIL_EXISTS', message: 'An account with that email already exists.', requestId: res.locals.requestId });
    if (existingWa) return res.status(409).json({ code: 'WHATSAPP_EXISTS', message: 'That WhatsApp number is already registered.', requestId: res.locals.requestId });

    const passwordHash = await argon2.hash(parsed.data.password, { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 });
    await ensurePlatformDefaults();
    const created = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          name: parsed.data.name,
          email: parsed.data.email,
          passwordHash,
          platformRole: 'customer',
        },
        select: { id: true, name: true, email: true, authVersion: true, platformRole: true },
      });
      const customer = await tx.customer.create({
        data: {
          userId: user.id,
          companyOrSchoolName: parsed.data.companyOrSchoolName,
          whatsappNumber: parsed.data.whatsappNumber,
          gstin: parsed.data.gstin ?? null,
          billingAddress: parsed.data.billingAddress || null,
        },
      });
      await recordPlatformAudit(tx, {
        actorId: user.id,
        actorRole: 'customer',
        action: 'customer.registered',
        entityType: 'customer',
        entityId: customer.id,
        metadata: { whatsappNumber: customer.whatsappNumber },
        ipAddress: req.ip,
      });
      return { user, customer };
    }, { maxWait: 5_000, timeout: 15_000 });

    const csrfToken = await establishSession(req, { ...created.user, platformRole: 'customer' });
    void sendWhatsAppMessage({
      toNumber: created.customer.whatsappNumber,
      customerId: created.customer.id,
      templateName: 'akai_welcome',
      body: `Welcome to Akai, ${created.user.name}! Your customer account for ${created.customer.companyOrSchoolName} is ready. Reply HELP anytime.`,
    }).catch(() => undefined);

    return res.status(201).json({
      user: { id: created.user.id, name: created.user.name, email: created.user.email },
      customer: created.customer,
      platformRole: 'customer',
      csrfToken,
    });
  } catch (e) { return next(e); }
});

/** Create a subscription order and return Admin UPI details + QR URI + WhatsApp link. */
saasPublicRouter.post('/orders', publicLimiter, async (req, res, next) => {
  try {
    if (!req.session.userId) {
      return res.status(401).json({ code: 'AUTH_REQUIRED', message: 'Sign in or create a customer account to place an order.', requestId: res.locals.requestId });
    }
    const parsed = saasOrderCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Check the selected plan and details.', details: parsed.error.flatten(), requestId: res.locals.requestId });
    }
    const idempotencyKey = req.get('Idempotency-Key');
    if (!idempotencyKey || idempotencyKey.length > 100) {
      return res.status(400).json({ code: 'IDEMPOTENCY_KEY_REQUIRED', message: 'Provide an Idempotency-Key header.', requestId: res.locals.requestId });
    }

    const customer = await prisma.customer.findUnique({ where: { userId: req.session.userId } });
    if (!customer || customer.status !== 'active') {
      return res.status(403).json({ code: 'CUSTOMER_REQUIRED', message: 'An active customer profile is required.', requestId: res.locals.requestId });
    }

    const existingOrder = await prisma.saaSOrder.findUnique({
      where: { idempotencyKey },
      include: { plan: true },
    });
    const billing = await prisma.billingPaymentConfig.findUnique({ where: { id: 'default' } });

    if (existingOrder) {
      if (existingOrder.customerId !== customer.id || existingOrder.planId !== parsed.data.planId) {
        return res.status(409).json({ code: 'IDEMPOTENCY_CONFLICT', message: 'Idempotency-Key was used for a different order.', requestId: res.locals.requestId });
      }
      const upiUri = billing ? buildUpiPaymentUri({ upiVpa: billing.upiVpa, upiPayeeName: billing.upiPayeeName, amountPaise: existingOrder.totalPaise, orderNumber: existingOrder.orderNumber }) : '';
      const whatsappText = `Hello Akai Billing, I created order ${existingOrder.orderNumber} for ${existingOrder.plan.name} (₹${(existingOrder.totalPaise / 100).toFixed(2)}). Please confirm after checking my UPI payment.`;
      return res.json({
        data: existingOrder,
        paymentInstructions: billing ? { ...billing, upiUri, whatsappLink: buildWhatsAppDeepLink(billing.whatsappSupportNumber, whatsappText) } : null,
        replay: true,
      });
    }

    const plan = await prisma.subscriptionPlan.findFirst({ where: { id: parsed.data.planId, isActive: true } });
    if (!plan) return res.status(404).json({ code: 'PLAN_NOT_FOUND', message: 'Selected plan is unavailable.', requestId: res.locals.requestId });

    let coupon = null;
    if (parsed.data.couponCode) {
      const candidate = await prisma.coupon.findUnique({ where: { code: parsed.data.couponCode } });
      const now = new Date();
      const applicableIds = Array.isArray(candidate?.applicablePlanIds) ? candidate!.applicablePlanIds.map(String) : [];
      if (
        !candidate || !candidate.active ||
        (candidate.validFrom && candidate.validFrom > now) ||
        (candidate.validUntil && candidate.validUntil < now) ||
        (candidate.maxRedemptions && candidate.redeemedCount >= candidate.maxRedemptions) ||
        (applicableIds.length > 0 && !applicableIds.includes(plan.id))
      ) {
        return res.status(400).json({ code: 'COUPON_INVALID', message: 'Coupon code is invalid or expired.', requestId: res.locals.requestId });
      }
      coupon = candidate;
    }

    const totals = calculateOrderTotals(plan.pricePaise, plan.gstRateBps, coupon ? { discountType: coupon.discountType, discountValue: coupon.discountValue } : null);
    const whatsappNumber = parsed.data.whatsappNumber ?? customer.whatsappNumber;

    const reusableOrder = await findReusablePendingOrder({
      customerId: customer.id,
      planId: plan.id,
      orderType: parsed.data.orderType,
      subscriptionId: parsed.data.subscriptionId ?? null,
      couponId: coupon?.id ?? null,
      installationId: parsed.data.installationId ?? null,
    });
    if (reusableOrder) {
      const upiUri = billing ? buildUpiPaymentUri({ upiVpa: billing.upiVpa, upiPayeeName: billing.upiPayeeName, amountPaise: reusableOrder.totalPaise, orderNumber: reusableOrder.orderNumber }) : '';
      const whatsappText = `Hello Akai Billing,\nOrder: ${reusableOrder.orderNumber}\nPlan: ${plan.name}\nAmount: ₹${(reusableOrder.totalPaise / 100).toFixed(2)}\nCompany: ${customer.companyOrSchoolName}`;
      return res.json({
        data: reusableOrder,
        paymentInstructions: billing ? { ...billing, upiUri, whatsappLink: buildWhatsAppDeepLink(billing.whatsappSupportNumber, whatsappText) } : null,
        replay: true,
      });
    }

    const created = await prisma.$transaction(async (tx) => {
      let subscriptionId = parsed.data.subscriptionId ?? null;
      if (!subscriptionId) {
        const sub = await tx.saaSSubscription.create({
          data: {
            customerId: customer.id,
            planId: plan.id,
            productId: plan.productId,
            status: 'pending_payment',
            pendingInstallId: parsed.data.installationId ?? null,
          },
        });
        subscriptionId = sub.id;
      } else if (parsed.data.installationId) {
        await tx.saaSSubscription.updateMany({
          where: { id: subscriptionId, customerId: customer.id },
          data: { pendingInstallId: parsed.data.installationId },
        });
      }

      const order = await tx.saaSOrder.create({
        data: {
          orderNumber: makeOrderNumber(),
          customerId: customer.id,
          subscriptionId,
          planId: plan.id,
          couponId: coupon?.id ?? null,
          orderType: parsed.data.orderType,
          subtotalPaise: totals.subtotalPaise,
          discountPaise: totals.discountPaise,
          gstPaise: totals.gstPaise,
          totalPaise: totals.totalPaise,
          currency: plan.currency,
          status: 'payment_pending',
          whatsappNumber,
          idempotencyKey,
        },
        include: { plan: true },
      });

      await recordPlatformAudit(tx, {
        actorId: req.session.userId,
        actorRole: 'customer',
        action: 'saas.order_created',
        entityType: 'saas_order',
        entityId: order.id,
        metadata: { orderNumber: order.orderNumber, planCode: plan.code, totalPaise: order.totalPaise },
        ipAddress: req.ip,
      });

      return order;
    });

    const upiUri = billing ? buildUpiPaymentUri({ upiVpa: billing.upiVpa, upiPayeeName: billing.upiPayeeName, amountPaise: created.totalPaise, orderNumber: created.orderNumber }) : '';
    const whatsappText = `Hello Akai Billing,\nOrder: ${created.orderNumber}\nPlan: ${plan.name}\nAmount: ₹${(created.totalPaise / 100).toFixed(2)}\nCompany: ${customer.companyOrSchoolName}${parsed.data.installationId ? `\nInstallation ID: ${parsed.data.installationId}` : ''}\nPlease confirm once you receive my UPI payment.`;

    void sendWhatsAppMessage({
      toNumber: whatsappNumber,
      customerId: customer.id,
      subscriptionId: created.subscriptionId,
      templateName: 'akai_order_created',
      body: `Order ${created.orderNumber} created for ${plan.name} (₹${(created.totalPaise / 100).toFixed(2)}). Pay to UPI: ${billing?.upiVpa ?? 'configured in portal'} and submit your UTR in the Customer Portal (${env.PUBLIC_APP_URL}/portal) or reply here.`,
    }).catch(() => undefined);

    return res.status(201).json({
      data: created,
      paymentInstructions: billing
        ? {
            upiVpa: billing.upiVpa,
            upiPayeeName: billing.upiPayeeName,
            bankName: billing.bankName,
            accountName: billing.accountName,
            accountNumber: billing.accountNumber,
            ifscCode: billing.ifscCode,
            paymentNote: billing.paymentNote,
            whatsappSupportNumber: billing.whatsappSupportNumber,
            upiUri,
            whatsappLink: buildWhatsAppDeepLink(billing.whatsappSupportNumber, whatsappText),
          }
        : null,
      replay: false,
    });
  } catch (e) { return next(e); }
});

/** Meta WhatsApp Business Cloud API Webhook verification handshake. */
saasPublicRouter.get('/webhooks/whatsapp', async (req, res, next) => {
  try {
    const mode = String(req.query['hub.mode'] ?? '');
    const token = String(req.query['hub.verify_token'] ?? '');
    const challenge = String(req.query['hub.challenge'] ?? '');
    if (mode !== 'subscribe' || !token) return res.status(403).end();

    const settings = await prisma.whatsAppSettings.findUnique({ where: { id: 'default' } });
    const suppliedHash = createHash('sha256').update(token, 'utf8').digest('hex');
    if (!settings?.verifyTokenHash || settings.verifyTokenHash !== suppliedHash) {
      return res.status(403).end();
    }
    return res.status(200).type('text/plain').send(challenge);
  } catch (e) { return next(e); }
});

/** Meta WhatsApp Business Cloud API Webhook inbound messages & delivery statuses. */
saasPublicRouter.post('/webhooks/whatsapp', async (req, res, next) => {
  try {
    const rawBody = req.body instanceof Buffer ? req.body : Buffer.from(JSON.stringify(req.body ?? {}));
    const settings = await prisma.whatsAppSettings.findUnique({ where: { id: 'default' } });
    if (env.WHATSAPP_PROVIDER === 'meta' && settings?.webhookSecretEncrypted) {
      const secret = decryptSecret(settings.webhookSecretEncrypted);
      const sig = req.get('X-Hub-Signature-256');
      if (!verifyMetaWebhookSignature(rawBody, sig, secret)) {
        return res.status(403).json({ code: 'WEBHOOK_SIGNATURE_INVALID', message: 'Invalid webhook signature.', requestId: res.locals.requestId });
      }
    }

    const payload = JSON.parse(rawBody.toString('utf8')) as {
      entry?: Array<{
        changes?: Array<{
          value?: {
            messages?: Array<{ id?: string; from?: string; type?: string; text?: { body?: string } }>;
            statuses?: Array<{ id?: string; status?: string; errors?: Array<{ code?: number; title?: string }> }>;
          };
        }>;
      }>;
    };

    for (const entry of payload.entry ?? []) {
      for (const change of entry.changes ?? []) {
        const value = change.value;
        for (const msg of value?.messages ?? []) {
          if (msg.from && msg.text?.body) {
            await processInboundWhatsAppText({
              fromNumber: msg.from,
              text: msg.text.body,
              waMessageId: msg.id ?? null,
              rawPayload: msg as unknown as Record<string, unknown>,
            });
          }
        }
        for (const st of value?.statuses ?? []) {
          if (st.id && st.status) {
            await updateWhatsAppMessageStatus(
              st.id,
              st.status,
              st.errors?.[0]?.code ? String(st.errors[0].code) : undefined,
              st.errors?.[0]?.title,
            );
          }
        }
      }
    }

    return res.status(200).json({ received: true });
  } catch (e) { return next(e); }
});
