import { Prisma } from '@prisma/client';
import { prisma } from '../db.js';

type DbLike = Prisma.TransactionClient | typeof prisma;

/** Ensure baseline SaaS catalog, payment config, and WhatsApp templates exist (idempotent). */
export async function ensurePlatformDefaults(db: DbLike = prisma) {
  let product = await db.product.findUnique({ where: { code: 'AKAI' } });
  if (!product) {
    product = await db.product.create({
      data: {
        code: 'AKAI',
        name: 'Akai School OS',
        description: 'Complete school management, attendance, offline fee ledger, and licensing suite.',
        installPrefix: 'AKAI-INST',
        active: true,
      },
    });
  }

  const planCount = await db.subscriptionPlan.count({ where: { productId: product.id } });
  if (planCount === 0) {
    await db.subscriptionPlan.createMany({
      data: [
        {
          productId: product.id,
          code: 'AKAI-MONTHLY',
          name: 'Starter Monthly',
          description: 'Full license with automated WhatsApp delivery and standard support.',
          billingCycle: 'monthly',
          durationDays: 30,
          pricePaise: 99_900,
          currency: 'INR',
          gstRateBps: 1800,
          maxActivations: 1,
          features: ['1 Installation ID binding', 'WhatsApp license delivery', 'Expiry & renewal alerts', 'Invoice & portal access'],
          limits: { maxStudents: 500 },
          isPublic: true,
          isActive: true,
          sortOrder: 1,
        },
        {
          productId: product.id,
          code: 'AKAI-6MONTH',
          name: 'Growth 6-Month',
          description: 'Best for mid-year terms with priority WhatsApp support and 2 transfers.',
          billingCycle: 'half_yearly',
          durationDays: 183,
          pricePaise: 499_900,
          currency: 'INR',
          gstRateBps: 1800,
          maxActivations: 1,
          features: ['All Monthly features', 'Save ~17% vs monthly', '2 license transfers included', 'Priority WhatsApp support'],
          limits: { maxStudents: 1500 },
          isPublic: true,
          isActive: true,
          sortOrder: 2,
        },
        {
          productId: product.id,
          code: 'AKAI-YEARLY',
          name: 'Enterprise Annual',
          description: 'Full academic year coverage with multi-device option and dedicated onboarding.',
          billingCycle: 'yearly',
          durationDays: 365,
          pricePaise: 899_900,
          currency: 'INR',
          gstRateBps: 1800,
          maxActivations: 2,
          features: ['Up to 2 activations', 'Save 25% vs monthly', 'Unlimited support tickets', 'Custom GST invoicing'],
          limits: { maxStudents: 5000 },
          isPublic: true,
          isActive: true,
          sortOrder: 3,
        },
      ],
      skipDuplicates: true,
    });
  }

  await db.billingPaymentConfig.upsert({
    where: { id: 'default' },
    create: {
      id: 'default',
      upiVpa: 'akai@upi',
      upiPayeeName: 'Akai Software Solutions',
      paymentNote: 'Include Order Number in UPI remarks and send UTR on WhatsApp.',
      whatsappSupportNumber: '+919000000000',
    },
    update: {},
  });

  await db.whatsAppSettings.upsert({
    where: { id: 'default' },
    create: {
      id: 'default',
      reminderDaysJson: [7, 3, 1],
      autoIssueOnInstallId: true,
      supportNumber: '+919000000000',
    },
    update: {},
  });

  const templates = [
    { name: 'akai_welcome', workflowEvent: 'welcome', bodyPreview: 'Welcome to Akai, {{name}}! Browse plans or reply HELP anytime.' },
    { name: 'akai_order_created', workflowEvent: 'order_created', bodyPreview: 'Order {{orderNumber}} for {{planName}} created. Pay ₹{{amount}} to UPI {{upiVpa}} and send your UTR.' },
    { name: 'akai_payment_confirmed', workflowEvent: 'payment_confirmed', bodyPreview: 'Payment verified for {{orderNumber}}! Please reply with your Installation ID (e.g. AKAI-INST-XXXX-XXXX-XXXX) to receive your license key.' },
    { name: 'akai_license_delivered', workflowEvent: 'license_delivered', bodyPreview: 'Your license for {{installationId}} is ready (expires {{expiresAt}}): {{licenseKey}}' },
    { name: 'akai_expiry_reminder', workflowEvent: 'expiry_reminder', bodyPreview: 'Heads up: your {{planName}} license expires in {{daysLeft}} day(s) on {{expiresAt}}. Renew in your portal or reply RENEW.' },
    { name: 'akai_transfer_update', workflowEvent: 'transfer_update', bodyPreview: 'Your license transfer to {{installationId}} is {{status}}. {{extra}}' },
  ];
  for (const tpl of templates) {
    await db.whatsAppTemplate.upsert({
      where: { name: tpl.name },
      create: { ...tpl, category: 'utility', language: 'en', metaStatus: 'approved' },
      update: {},
    });
  }

  return product;
}
