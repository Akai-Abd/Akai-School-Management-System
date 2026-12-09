import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { INSTALLATION_ID_REGEX, normalizeWhatsappPhone } from '@akai/contracts';
import { prisma } from '../db.js';
import { env } from '../env.js';
import { decryptSecret } from './crypto-secrets.js';
import { executeLicenseTransferInTx, issueLicenseInTx } from './license-service.js';
import { buildWhatsAppDeepLink } from './upi-billing.js';

export function verifyMetaWebhookSignature(rawBody: Buffer, signatureHeader: string | undefined, appSecret: string): boolean {
  if (!signatureHeader || !appSecret) return false;
  const expected = `sha256=${createHmac('sha256', appSecret).update(rawBody).digest('hex')}`;
  const a = Buffer.from(signatureHeader);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function sendWhatsAppMessage(params: {
  toNumber: string;
  body: string;
  customerId?: string | null | undefined;
  subscriptionId?: string | null | undefined;
  templateName?: string | null | undefined;
  messageType?: 'text' | 'template' | undefined;
  payload?: Record<string, unknown> | undefined;
}) {
  const normalizedTo = normalizeWhatsappPhone(params.toNumber);
  const settings = await prisma.whatsAppSettings.findUnique({ where: { id: 'default' } });

  const msg = await prisma.whatsAppMessage.create({
    data: {
      customerId: params.customerId ?? null,
      subscriptionId: params.subscriptionId ?? null,
      direction: 'outbound',
      toOrFromNumber: normalizedTo,
      messageType: params.messageType ?? (params.templateName ? 'template' : 'text'),
      templateName: params.templateName ?? null,
      body: params.body,
      payload: (params.payload ?? {}) as Prisma.InputJsonValue,
      status: 'queued',
    },
  });

  if (env.WHATSAPP_PROVIDER === 'sandbox' || !settings?.phoneNumberId || !settings.encryptedAccessToken) {
    return prisma.whatsAppMessage.update({
      where: { id: msg.id },
      data: {
        status: 'delivered',
        waMessageId: `wamid.sandbox.${randomBytes(8).toString('hex')}`,
      },
    });
  }

  try {
    const token = decryptSecret(settings.encryptedAccessToken);
    const digitsOnly = normalizedTo.replace(/^\+/, '');
    const graphBody =
      params.templateName && params.messageType === 'template'
        ? {
            messaging_product: 'whatsapp',
            to: digitsOnly,
            type: 'template',
            template: {
              name: params.templateName,
              language: { code: 'en' },
              ...(Array.isArray(params.payload?.components) ? { components: params.payload?.components } : {}),
            },
          }
        : {
            messaging_product: 'whatsapp',
            to: digitsOnly,
            type: 'text',
            text: { preview_url: false, body: params.body },
          };

    const res = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(settings.phoneNumberId)}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(graphBody),
    });

    const data = (await res.json().catch(() => ({}))) as {
      messages?: Array<{ id?: string }>;
      error?: { code?: number; message?: string };
    };

    if (!res.ok) {
      const errorCode = String(data.error?.code ?? res.status);
      const errorMessage = String(data.error?.message ?? 'WhatsApp Cloud API request failed.').slice(0, 400);
      await prisma.whatsAppMessage.update({
        where: { id: msg.id },
        data: { status: 'failed', errorCode, errorMessage },
      });
      await prisma.backgroundJob.create({
        data: {
          kind: 'whatsapp_send',
          payload: { messageId: msg.id },
          runAt: new Date(Date.now() + 60_000),
        },
      });
      return prisma.whatsAppMessage.findUniqueOrThrow({ where: { id: msg.id } });
    }

    return prisma.whatsAppMessage.update({
      where: { id: msg.id },
      data: {
        status: 'sent',
        waMessageId: data.messages?.[0]?.id ?? null,
      },
    });
  } catch (err) {
    const errorMessage = (err instanceof Error ? err.message : 'WhatsApp delivery error').slice(0, 400);
    await prisma.whatsAppMessage.update({
      where: { id: msg.id },
      data: { status: 'failed', errorCode: 'NETWORK_ERROR', errorMessage },
    });
    await prisma.backgroundJob.create({
      data: {
        kind: 'whatsapp_send',
        payload: { messageId: msg.id },
        runAt: new Date(Date.now() + 60_000),
      },
    });
    return prisma.whatsAppMessage.findUniqueOrThrow({ where: { id: msg.id } });
  }
}

export async function processInboundWhatsAppText(params: {
  fromNumber: string;
  text: string;
  waMessageId?: string | null | undefined;
  rawPayload?: Record<string, unknown> | undefined;
}) {
  const normalizedFrom = normalizeWhatsappPhone(params.fromNumber);
  const text = params.text.trim();
  const customer = await prisma.customer.findUnique({
    where: { whatsappNumber: normalizedFrom },
    include: {
      user: { select: { id: true, name: true, email: true } },
      subscriptions: { orderBy: { createdAt: 'desc' }, include: { plan: true, product: true } },
    },
  });

  const inbound = await prisma.whatsAppMessage.create({
    data: {
      customerId: customer?.id ?? null,
      direction: 'inbound',
      waMessageId: params.waMessageId ?? null,
      toOrFromNumber: normalizedFrom,
      messageType: 'text',
      body: text,
      payload: (params.rawPayload ?? {}) as Prisma.InputJsonValue,
      status: 'delivered',
    },
  });

  if (!customer) {
    await sendWhatsAppMessage({
      toNumber: normalizedFrom,
      body: `Welcome to Akai! We could not find an account registered with ${normalizedFrom}. Please register and place your plan order on ${env.PUBLIC_APP_URL}, then reply here.`,
    });
    return { inbound, outcome: 'unknown_customer' as const };
  }

  // 1. Check for Installation ID in customer message
  const installMatch = text.toUpperCase().match(/[A-Z]{2,6}-INST(?:-[A-Z0-9]{4}){3}/);
  if (installMatch && INSTALLATION_ID_REGEX.test(installMatch[0])) {
    const installationId = installMatch[0];
    const settings = await prisma.whatsAppSettings.findUnique({ where: { id: 'default' } });
    const awaitingSub = customer.subscriptions.find((s) => s.status === 'awaiting_installation_id');

    if (!awaitingSub) {
      const pendingPaySub = customer.subscriptions.find((s) => s.status === 'pending_payment');
      if (pendingPaySub) {
        await prisma.saaSSubscription.update({
          where: { id: pendingPaySub.id },
          data: { pendingInstallId: installationId },
        });
        await sendWhatsAppMessage({
          toNumber: normalizedFrom,
          customerId: customer.id,
          subscriptionId: pendingPaySub.id,
          body: `Saved your Installation ID (${installationId}). Once your UPI payment is verified by our billing team, your signed license key will be delivered here automatically.`,
        });
        return { inbound, outcome: 'saved_pending_payment' as const };
      }

      await sendWhatsAppMessage({
        toNumber: normalizedFrom,
        customerId: customer.id,
        body: `We received Installation ID ${installationId}, but no paid subscription is currently awaiting activation. Visit ${env.PUBLIC_APP_URL} to choose a plan or renew.`,
      });
      return { inbound, outcome: 'no_awaiting_subscription' as const };
    }

    if (settings && !settings.autoIssueOnInstallId) {
      await prisma.saaSSubscription.update({
        where: { id: awaitingSub.id },
        data: { pendingInstallId: installationId },
      });
      await sendWhatsAppMessage({
        toNumber: normalizedFrom,
        customerId: customer.id,
        subscriptionId: awaitingSub.id,
        body: `Received Installation ID ${installationId}. An administrator will issue your license shortly.`,
      });
      return { inbound, outcome: 'queued_for_admin' as const };
    }

    const license = await prisma.$transaction((tx) =>
      issueLicenseInTx(tx, {
        customerId: customer.id,
        subscriptionId: awaitingSub.id,
        installationId,
        planId: awaitingSub.planId,
        issueType: 'initial',
        actorRole: 'whatsapp_automation',
        reason: 'Issued automatically via WhatsApp Installation ID submission',
      }),
    );

    await sendWhatsAppMessage({
      toNumber: normalizedFrom,
      customerId: customer.id,
      subscriptionId: awaitingSub.id,
      templateName: 'akai_license_delivered',
      body: `License Activated!\nPlan: ${awaitingSub.plan.name}\nInstallation ID: ${license.installationId}\nLicense No: ${license.licenseNumber}\nExpires: ${license.expiresAt.toISOString().slice(0, 10)}\n\nLicense Key:\n${license.licenseKey}`,
      payload: { licenseId: license.id, licenseNumber: license.licenseNumber },
    });

    return { inbound, outcome: 'license_issued' as const, licenseId: license.id };
  }

  // 2. Check for Deactivation Code + New Installation ID for transfer
  const deactMatch = text.match(/\b(?:AKAI-DEACT-|ARS-DEACT-)[A-Za-z0-9+/=_-]+/);
  if (deactMatch) {
    const newIdMatch = text.toUpperCase().match(/[A-Z]{2,6}-INST(?:-[A-Z0-9]{4}){3}/);
    if (!newIdMatch) {
      await sendWhatsAppMessage({
        toNumber: normalizedFrom,
        customerId: customer.id,
        body: 'We received your deactivation code. Please include your NEW Installation ID (e.g. AKAI-INST-XXXX-XXXX-XXXX) in the same message or submit the transfer in your Customer Portal.',
      });
      return { inbound, outcome: 'transfer_needs_new_id' as const };
    }
    try {
      const result = await prisma.$transaction((tx) =>
        executeLicenseTransferInTx(tx, {
          deactivationCode: deactMatch[0],
          newInstallationId: newIdMatch[0],
          policy: 'keep_expiry',
          customerId: customer.id,
          requestedVia: 'whatsapp',
          autoApprove: false,
        }),
      );
      await sendWhatsAppMessage({
        toNumber: normalizedFrom,
        customerId: customer.id,
        templateName: 'akai_transfer_update',
        body: `Transfer request (${result.transfer.id.slice(0, 8)}) for ${newIdMatch[0]} has been logged for admin review. You will receive your replacement key here once approved.`,
      });
      return { inbound, outcome: 'transfer_requested' as const };
    } catch (err) {
      await sendWhatsAppMessage({
        toNumber: normalizedFrom,
        customerId: customer.id,
        body: `Transfer request could not be processed: ${err instanceof Error ? err.message : 'Invalid deactivation code.'}`,
      });
      return { inbound, outcome: 'transfer_invalid' as const };
    }
  }

  // 3. Keyword helpers: STATUS / RENEW / HELP
  const upper = text.toUpperCase();
  if (upper === 'STATUS' || upper === 'RENEW' || upper === 'HELP') {
    const latest = customer.subscriptions[0];
    const billing = await prisma.billingPaymentConfig.findUnique({ where: { id: 'default' } });
    if (upper === 'STATUS') {
      const summary = latest
        ? `Subscription: ${latest.plan.name} (${latest.status.replace(/_/g, ' ')})\nExpires: ${latest.expiresAt ? latest.expiresAt.toISOString().slice(0, 10) : 'Pending activation'}`
        : 'No subscriptions found yet.';
      await sendWhatsAppMessage({ toNumber: normalizedFrom, customerId: customer.id, body: summary });
    } else if (upper === 'RENEW') {
      const renewalUrl = `${env.PUBLIC_APP_URL}/portal`;
      const waLink = billing ? buildWhatsAppDeepLink(billing.whatsappSupportNumber, `Renew subscription for ${customer.companyOrSchoolName} (${customer.whatsappNumber})`) : '';
      await sendWhatsAppMessage({
        toNumber: normalizedFrom,
        customerId: customer.id,
        body: `To renew your plan, sign in to your Customer Portal: ${renewalUrl}${waLink ? `\nOr chat with billing: ${waLink}` : ''}`,
      });
    } else {
      await sendWhatsAppMessage({
        toNumber: normalizedFrom,
        customerId: customer.id,
        body: `Akai WhatsApp Assistant:\n• Reply with your Installation ID (AKAI-INST-XXXX-XXXX-XXXX) after payment confirmation to get your license key.\n• Reply STATUS to check your plan.\n• Reply RENEW to renew your subscription.\n• Or write your question and our support team will reply.`,
      });
    }
    return { inbound, outcome: 'keyword_replied' as const };
  }

  return { inbound, outcome: 'logged_for_support' as const };
}

export async function updateWhatsAppMessageStatus(waMessageId: string, status: string, errorCode?: string, errorMessage?: string) {
  const mapped =
    status === 'sent' || status === 'delivered' || status === 'read' || status === 'failed'
      ? status
      : null;
  if (!mapped) return;
  await prisma.whatsAppMessage.updateMany({
    where: { waMessageId },
    data: {
      status: mapped,
      ...(errorCode ? { errorCode } : {}),
      ...(errorMessage ? { errorMessage: errorMessage.slice(0, 400) } : {}),
    },
  });
}
