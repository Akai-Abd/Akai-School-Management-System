import { prisma } from '../db.js';
import { recordPlatformAudit } from './audit.js';
import { sendWhatsAppMessage } from './whatsapp-service.js';
import { env } from '../env.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Scans active subscriptions for configurable expiry reminders (default 7, 3, 1 days),
 * expires overdue subscriptions/licenses, and retries failed WhatsApp jobs.
 */
export async function runExpiryAndRetryPass(now = new Date()) {
  const settings = await prisma.whatsAppSettings.findUnique({ where: { id: 'default' } });
  const configuredDays = Array.isArray(settings?.reminderDaysJson)
    ? settings!.reminderDaysJson.map(Number).filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => b - a)
    : [7, 3, 1];

  let remindersSent = 0;
  let expiredCount = 0;
  let jobsRetried = 0;

  // 1. Expire subscriptions past expiresAt
  const overdueSubs = await prisma.saaSSubscription.findMany({
    where: { status: 'active', expiresAt: { lte: now } },
    include: { customer: true, plan: true },
    take: 200,
  });

  for (const sub of overdueSubs) {
    await prisma.$transaction(async (tx) => {
      await tx.saaSSubscription.update({
        where: { id: sub.id },
        data: { status: 'expired', lastReminderStage: 'expired' },
      });
      await tx.license.updateMany({
        where: { subscriptionId: sub.id, status: 'active' },
        data: { status: 'expired' },
      });
      await recordPlatformAudit(tx, {
        actorRole: 'scheduler',
        action: 'subscription.expired',
        entityType: 'saas_subscription',
        entityId: sub.id,
        metadata: { customerId: sub.customerId, expiresAt: sub.expiresAt?.toISOString() },
      });
    });
    expiredCount += 1;
    void sendWhatsAppMessage({
      toNumber: sub.customer.whatsappNumber,
      customerId: sub.customerId,
      subscriptionId: sub.id,
      templateName: 'akai_expiry_reminder',
      body: `Your ${sub.plan.name} subscription has expired. Renew anytime in your Customer Portal (${env.PUBLIC_APP_URL}/portal) or reply RENEW.`,
    }).catch(() => undefined);
  }

  // 2. Send configurable pre-expiry reminders
  const maxReminderDays = configuredDays[0] ?? 7;
  const windowEnd = new Date(now.getTime() + maxReminderDays * DAY_MS);
  const upcomingSubs = await prisma.saaSSubscription.findMany({
    where: { status: 'active', expiresAt: { gt: now, lte: windowEnd } },
    include: { customer: true, plan: true },
    take: 200,
  });

  for (const sub of upcomingSubs) {
    if (!sub.expiresAt) continue;
    const daysLeft = Math.ceil((sub.expiresAt.getTime() - now.getTime()) / DAY_MS);
    const matchingStage = [...configuredDays].sort((a, b) => a - b).find((d) => daysLeft <= d);
    if (!matchingStage) continue;

    const stageTag = `${matchingStage}d`;
    const prevNum = Number.parseInt(sub.lastReminderStage, 10);
    // Only send if we haven't already sent this or a closer stage (e.g. 7d -> 3d -> 1d)
    if (sub.lastReminderStage === stageTag || (Number.isFinite(prevNum) && prevNum <= matchingStage)) continue;

    await prisma.saaSSubscription.update({
      where: { id: sub.id },
      data: { lastReminderStage: stageTag },
    });

    await sendWhatsAppMessage({
      toNumber: sub.customer.whatsappNumber,
      customerId: sub.customerId,
      subscriptionId: sub.id,
      templateName: 'akai_expiry_reminder',
      body: `Reminder: Your ${sub.plan.name} subscription expires in ${daysLeft} day(s) on ${sub.expiresAt.toISOString().slice(0, 10)}. Renew in ${env.PUBLIC_APP_URL}/portal or reply RENEW.`,
    });
    remindersSent += 1;
  }

  // 3. Retry pending background WhatsApp sends
  const pendingJobs = await prisma.backgroundJob.findMany({
    where: { kind: 'whatsapp_send', status: 'pending', runAt: { lte: now }, attempts: { lt: 5 } },
    take: 50,
  });

  for (const job of pendingJobs) {
    const msgId = (job.payload as { messageId?: string })?.messageId;
    if (!msgId) {
      await prisma.backgroundJob.update({ where: { id: job.id }, data: { status: 'failed', lastError: 'Missing messageId' } });
      continue;
    }
    const msg = await prisma.whatsAppMessage.findUnique({ where: { id: msgId } });
    if (!msg || msg.status !== 'failed') {
      await prisma.backgroundJob.update({ where: { id: job.id }, data: { status: 'completed' } });
      continue;
    }
    const retried = await sendWhatsAppMessage({
      toNumber: msg.toOrFromNumber,
      customerId: msg.customerId,
      subscriptionId: msg.subscriptionId,
      templateName: msg.templateName,
      body: msg.body,
    });
    jobsRetried += 1;
    await prisma.backgroundJob.update({
      where: { id: job.id },
      data: {
        status: retried.status === 'failed' ? 'pending' : 'completed',
        attempts: { increment: 1 },
        runAt: new Date(now.getTime() + (job.attempts + 1) * 5 * 60_000),
      },
    });
  }

  return { remindersSent, expiredCount, jobsRetried };
}
