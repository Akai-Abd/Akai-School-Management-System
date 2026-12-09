-- Add customer role and platformRole column on User
ALTER TYPE "RoleCode" ADD VALUE IF NOT EXISTS 'customer';
ALTER TABLE "User" ADD COLUMN "platformRole" "RoleCode";

-- SaaS Enums
CREATE TYPE "BillingCycle" AS ENUM ('monthly', 'quarterly', 'half_yearly', 'yearly', 'custom');
CREATE TYPE "DiscountType" AS ENUM ('percent', 'flat');
CREATE TYPE "CustomerStatus" AS ENUM ('active', 'suspended');
CREATE TYPE "SaaSSubscriptionStatus" AS ENUM ('pending_payment', 'awaiting_installation_id', 'active', 'past_due', 'expired', 'suspended', 'cancelled');
CREATE TYPE "SaaSOrderType" AS ENUM ('new', 'renewal', 'upgrade', 'downgrade');
CREATE TYPE "SaaSOrderStatus" AS ENUM ('created', 'payment_pending', 'paid', 'failed', 'refunded', 'cancelled');
CREATE TYPE "SaaSPaymentStatus" AS ENUM ('submitted', 'verified', 'rejected', 'refunded');
CREATE TYPE "LicenseStatus" AS ENUM ('active', 'transferred', 'revoked', 'expired', 'superseded');
CREATE TYPE "LicenseIssueType" AS ENUM ('initial', 'renewal', 'transfer', 'replacement', 'manual');
CREATE TYPE "TransferPolicy" AS ENUM ('keep_expiry', 'reset_from_transfer');
CREATE TYPE "TransferStatus" AS ENUM ('requested', 'approved', 'completed', 'rejected');
CREATE TYPE "WhatsAppDirection" AS ENUM ('outbound', 'inbound');
CREATE TYPE "WhatsAppMessageStatus" AS ENUM ('queued', 'sent', 'delivered', 'read', 'failed');

-- Product
CREATE TABLE "Product" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" VARCHAR(24) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(400) NOT NULL DEFAULT '',
    "installPrefix" VARCHAR(24) NOT NULL DEFAULT 'AKAI-INST',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "Product_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Product_code_key" ON "Product"("code");

-- SubscriptionPlan
CREATE TABLE "SubscriptionPlan" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "productId" UUID NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(500) NOT NULL DEFAULT '',
    "billingCycle" "BillingCycle" NOT NULL,
    "durationDays" INTEGER NOT NULL,
    "pricePaise" INTEGER NOT NULL CHECK ("pricePaise" >= 0),
    "currency" CHAR(3) NOT NULL DEFAULT 'INR',
    "gstRateBps" INTEGER NOT NULL DEFAULT 1800,
    "maxActivations" INTEGER NOT NULL DEFAULT 1,
    "features" JSONB NOT NULL DEFAULT '[]',
    "limits" JSONB NOT NULL DEFAULT '{}',
    "isPublic" BOOLEAN NOT NULL DEFAULT true,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "SubscriptionPlan_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SubscriptionPlan_code_key" ON "SubscriptionPlan"("code");
CREATE INDEX "SubscriptionPlan_productId_isActive_isPublic_sortOrder_idx" ON "SubscriptionPlan"("productId", "isActive", "isPublic", "sortOrder");

-- Coupon
CREATE TABLE "Coupon" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" VARCHAR(40) NOT NULL,
    "discountType" "DiscountType" NOT NULL,
    "discountValue" INTEGER NOT NULL CHECK ("discountValue" > 0),
    "maxRedemptions" INTEGER,
    "redeemedCount" INTEGER NOT NULL DEFAULT 0,
    "validFrom" TIMESTAMPTZ(6),
    "validUntil" TIMESTAMPTZ(6),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "applicablePlanIds" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "Coupon_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Coupon_code_key" ON "Coupon"("code");

-- Customer
CREATE TABLE "Customer" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "userId" UUID NOT NULL,
    "companyOrSchoolName" VARCHAR(160) NOT NULL,
    "whatsappNumber" VARCHAR(24) NOT NULL,
    "gstin" VARCHAR(20),
    "billingAddress" VARCHAR(400),
    "linkedSchoolId" UUID,
    "status" "CustomerStatus" NOT NULL DEFAULT 'active',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "Customer_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Customer_userId_key" ON "Customer"("userId");
CREATE UNIQUE INDEX "Customer_whatsappNumber_key" ON "Customer"("whatsappNumber");
CREATE INDEX "Customer_status_createdAt_idx" ON "Customer"("status", "createdAt");

-- BillingPaymentConfig
CREATE TABLE "BillingPaymentConfig" (
    "id" VARCHAR(32) NOT NULL DEFAULT 'default',
    "upiVpa" VARCHAR(120) NOT NULL,
    "upiPayeeName" VARCHAR(120) NOT NULL,
    "bankName" VARCHAR(120) NOT NULL DEFAULT '',
    "accountName" VARCHAR(120) NOT NULL DEFAULT '',
    "accountNumber" VARCHAR(40) NOT NULL DEFAULT '',
    "ifscCode" VARCHAR(20) NOT NULL DEFAULT '',
    "paymentNote" VARCHAR(240) NOT NULL DEFAULT '',
    "whatsappSupportNumber" VARCHAR(24) NOT NULL,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "BillingPaymentConfig_pkey" PRIMARY KEY ("id")
);

-- SaaSSubscription
CREATE TABLE "SaaSSubscription" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "customerId" UUID NOT NULL,
    "planId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "status" "SaaSSubscriptionStatus" NOT NULL DEFAULT 'pending_payment',
    "pendingInstallId" VARCHAR(40),
    "startsAt" TIMESTAMPTZ(6),
    "expiresAt" TIMESTAMPTZ(6),
    "autoRenew" BOOLEAN NOT NULL DEFAULT false,
    "lastReminderStage" VARCHAR(16) NOT NULL DEFAULT 'none',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "SaaSSubscription_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SaaSSubscription_customerId_status_idx" ON "SaaSSubscription"("customerId", "status");
CREATE INDEX "SaaSSubscription_status_expiresAt_idx" ON "SaaSSubscription"("status", "expiresAt");

-- SaaSOrder
CREATE TABLE "SaaSOrder" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "orderNumber" VARCHAR(40) NOT NULL,
    "customerId" UUID NOT NULL,
    "subscriptionId" UUID,
    "planId" UUID NOT NULL,
    "couponId" UUID,
    "orderType" "SaaSOrderType" NOT NULL DEFAULT 'new',
    "subtotalPaise" INTEGER NOT NULL CHECK ("subtotalPaise" >= 0),
    "discountPaise" INTEGER NOT NULL DEFAULT 0 CHECK ("discountPaise" >= 0),
    "gstPaise" INTEGER NOT NULL DEFAULT 0 CHECK ("gstPaise" >= 0),
    "totalPaise" INTEGER NOT NULL CHECK ("totalPaise" >= 0),
    "currency" CHAR(3) NOT NULL DEFAULT 'INR',
    "status" "SaaSOrderStatus" NOT NULL DEFAULT 'payment_pending',
    "whatsappNumber" VARCHAR(24) NOT NULL,
    "idempotencyKey" VARCHAR(100) NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "SaaSOrder_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SaaSOrder_orderNumber_key" ON "SaaSOrder"("orderNumber");
CREATE UNIQUE INDEX "SaaSOrder_idempotencyKey_key" ON "SaaSOrder"("idempotencyKey");
CREATE INDEX "SaaSOrder_customerId_createdAt_idx" ON "SaaSOrder"("customerId", "createdAt");
CREATE INDEX "SaaSOrder_status_createdAt_idx" ON "SaaSOrder"("status", "createdAt");

-- SaaSPayment
CREATE TABLE "SaaSPayment" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "orderId" UUID NOT NULL,
    "provider" VARCHAR(32) NOT NULL DEFAULT 'upi_direct',
    "method" VARCHAR(32) NOT NULL DEFAULT 'upi',
    "amountPaise" INTEGER NOT NULL CHECK ("amountPaise" >= 0),
    "status" "SaaSPaymentStatus" NOT NULL DEFAULT 'submitted',
    "utrOrReference" VARCHAR(80) NOT NULL,
    "payerUpiId" VARCHAR(120),
    "notes" VARCHAR(240),
    "verifiedById" UUID,
    "verifiedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "SaaSPayment_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SaaSPayment_orderId_status_idx" ON "SaaSPayment"("orderId", "status");
CREATE INDEX "SaaSPayment_utrOrReference_idx" ON "SaaSPayment"("utrOrReference");
CREATE UNIQUE INDEX "SaaSPayment_verified_utr_unique" ON "SaaSPayment"("utrOrReference") WHERE "status" = 'verified';

-- SaaSInvoice
CREATE TABLE "SaaSInvoice" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "invoiceNumber" VARCHAR(40) NOT NULL,
    "orderId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "subtotalPaise" INTEGER NOT NULL,
    "discountPaise" INTEGER NOT NULL,
    "gstPaise" INTEGER NOT NULL,
    "totalPaise" INTEGER NOT NULL,
    "issuedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    CONSTRAINT "SaaSInvoice_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SaaSInvoice_invoiceNumber_key" ON "SaaSInvoice"("invoiceNumber");
CREATE UNIQUE INDEX "SaaSInvoice_orderId_key" ON "SaaSInvoice"("orderId");
CREATE INDEX "SaaSInvoice_customerId_issuedAt_idx" ON "SaaSInvoice"("customerId", "issuedAt");

-- License
CREATE TABLE "License" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "licenseNumber" VARCHAR(40) NOT NULL,
    "customerId" UUID NOT NULL,
    "subscriptionId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "planId" UUID NOT NULL,
    "installationId" VARCHAR(40) NOT NULL,
    "keyId" VARCHAR(24) NOT NULL,
    "nonce" VARCHAR(64) NOT NULL,
    "payloadJson" JSONB NOT NULL,
    "signature" TEXT NOT NULL,
    "licenseKey" TEXT NOT NULL,
    "licenseKeyHash" CHAR(64) NOT NULL,
    "issuedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "status" "LicenseStatus" NOT NULL DEFAULT 'active',
    "issueType" "LicenseIssueType" NOT NULL DEFAULT 'initial',
    "maxActivations" INTEGER NOT NULL DEFAULT 1,
    "revokedAt" TIMESTAMPTZ(6),
    "revokeReason" VARCHAR(240),
    "issuedById" UUID,
    CONSTRAINT "License_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "License_licenseNumber_key" ON "License"("licenseNumber");
CREATE UNIQUE INDEX "License_nonce_key" ON "License"("nonce");
CREATE UNIQUE INDEX "License_licenseKeyHash_key" ON "License"("licenseKeyHash");
CREATE INDEX "License_installationId_status_idx" ON "License"("installationId", "status");
CREATE INDEX "License_customerId_issuedAt_idx" ON "License"("customerId", "issuedAt");

-- LicenseActivation
CREATE TABLE "LicenseActivation" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "licenseId" UUID NOT NULL,
    "installationId" VARCHAR(40) NOT NULL,
    "appVersion" VARCHAR(40),
    "machineLabel" VARCHAR(120),
    "ipAddress" VARCHAR(64),
    "activatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deactivatedAt" TIMESTAMPTZ(6),
    "deactivationCodeHash" CHAR(64),
    CONSTRAINT "LicenseActivation_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "LicenseActivation_deactivationCodeHash_key" ON "LicenseActivation"("deactivationCodeHash");
CREATE INDEX "LicenseActivation_licenseId_deactivatedAt_idx" ON "LicenseActivation"("licenseId", "deactivatedAt");

-- LicenseTransfer
CREATE TABLE "LicenseTransfer" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "customerId" UUID NOT NULL,
    "oldLicenseId" UUID NOT NULL,
    "newLicenseId" UUID,
    "oldInstallationId" VARCHAR(40) NOT NULL,
    "newInstallationId" VARCHAR(40) NOT NULL,
    "deactivationCodeHash" CHAR(64) NOT NULL,
    "policy" "TransferPolicy" NOT NULL DEFAULT 'keep_expiry',
    "status" "TransferStatus" NOT NULL DEFAULT 'requested',
    "requestedVia" VARCHAR(24) NOT NULL DEFAULT 'portal',
    "approvedById" UUID,
    "reason" VARCHAR(240),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "LicenseTransfer_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "LicenseTransfer_deactivationCodeHash_key" ON "LicenseTransfer"("deactivationCodeHash");
CREATE INDEX "LicenseTransfer_customerId_status_idx" ON "LicenseTransfer"("customerId", "status");

-- WhatsAppSettings
CREATE TABLE "WhatsAppSettings" (
    "id" VARCHAR(32) NOT NULL DEFAULT 'default',
    "phoneNumberId" VARCHAR(80) NOT NULL DEFAULT '',
    "wabaId" VARCHAR(80) NOT NULL DEFAULT '',
    "encryptedAccessToken" TEXT NOT NULL DEFAULT '',
    "verifyTokenHash" CHAR(64) NOT NULL DEFAULT '',
    "webhookSecretEncrypted" TEXT NOT NULL DEFAULT '',
    "reminderDaysJson" JSONB NOT NULL DEFAULT '[7,3,1]',
    "autoIssueOnInstallId" BOOLEAN NOT NULL DEFAULT true,
    "supportNumber" VARCHAR(24) NOT NULL DEFAULT '+919000000000',
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "WhatsAppSettings_pkey" PRIMARY KEY ("id")
);

-- WhatsAppTemplate
CREATE TABLE "WhatsAppTemplate" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" VARCHAR(120) NOT NULL,
    "category" VARCHAR(24) NOT NULL DEFAULT 'utility',
    "language" VARCHAR(16) NOT NULL DEFAULT 'en',
    "bodyPreview" VARCHAR(1024) NOT NULL,
    "metaStatus" VARCHAR(24) NOT NULL DEFAULT 'approved',
    "workflowEvent" VARCHAR(40) NOT NULL DEFAULT 'custom',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "WhatsAppTemplate_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WhatsAppTemplate_name_key" ON "WhatsAppTemplate"("name");

-- WhatsAppMessage
CREATE TABLE "WhatsAppMessage" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "customerId" UUID,
    "subscriptionId" UUID,
    "direction" "WhatsAppDirection" NOT NULL,
    "waMessageId" VARCHAR(120),
    "toOrFromNumber" VARCHAR(24) NOT NULL,
    "messageType" VARCHAR(24) NOT NULL DEFAULT 'text',
    "templateName" VARCHAR(120),
    "body" TEXT NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "status" "WhatsAppMessageStatus" NOT NULL DEFAULT 'queued',
    "errorCode" VARCHAR(40),
    "errorMessage" VARCHAR(400),
    "retryCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "WhatsAppMessage_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WhatsAppMessage_waMessageId_key" ON "WhatsAppMessage"("waMessageId");
CREATE INDEX "WhatsAppMessage_toOrFromNumber_createdAt_idx" ON "WhatsAppMessage"("toOrFromNumber", "createdAt");
CREATE INDEX "WhatsAppMessage_status_createdAt_idx" ON "WhatsAppMessage"("status", "createdAt");

-- BackgroundJob
CREATE TABLE "BackgroundJob" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "kind" VARCHAR(40) NOT NULL,
    "dedupeKey" VARCHAR(160),
    "payload" JSONB NOT NULL DEFAULT '{}',
    "status" VARCHAR(24) NOT NULL DEFAULT 'pending',
    "runAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" VARCHAR(400),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "BackgroundJob_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BackgroundJob_dedupeKey_key" ON "BackgroundJob"("dedupeKey");
CREATE INDEX "BackgroundJob_status_runAt_idx" ON "BackgroundJob"("status", "runAt");

-- PlatformAuditLog
CREATE TABLE "PlatformAuditLog" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "actorId" UUID,
    "actorRole" VARCHAR(40) NOT NULL DEFAULT 'system',
    "action" VARCHAR(120) NOT NULL,
    "entityType" VARCHAR(80) NOT NULL,
    "entityId" VARCHAR(80) NOT NULL,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "ipAddress" VARCHAR(64),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PlatformAuditLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PlatformAuditLog_createdAt_idx" ON "PlatformAuditLog"("createdAt");
CREATE INDEX "PlatformAuditLog_entityType_entityId_idx" ON "PlatformAuditLog"("entityType", "entityId");

-- Foreign Keys
ALTER TABLE "SubscriptionPlan" ADD CONSTRAINT "SubscriptionPlan_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_linkedSchoolId_fkey" FOREIGN KEY ("linkedSchoolId") REFERENCES "School"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SaaSSubscription" ADD CONSTRAINT "SaaSSubscription_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaaSSubscription" ADD CONSTRAINT "SaaSSubscription_planId_fkey" FOREIGN KEY ("planId") REFERENCES "SubscriptionPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaaSSubscription" ADD CONSTRAINT "SaaSSubscription_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaaSOrder" ADD CONSTRAINT "SaaSOrder_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaaSOrder" ADD CONSTRAINT "SaaSOrder_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "SaaSSubscription"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SaaSOrder" ADD CONSTRAINT "SaaSOrder_planId_fkey" FOREIGN KEY ("planId") REFERENCES "SubscriptionPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaaSOrder" ADD CONSTRAINT "SaaSOrder_couponId_fkey" FOREIGN KEY ("couponId") REFERENCES "Coupon"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SaaSPayment" ADD CONSTRAINT "SaaSPayment_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "SaaSOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaaSPayment" ADD CONSTRAINT "SaaSPayment_verifiedById_fkey" FOREIGN KEY ("verifiedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SaaSInvoice" ADD CONSTRAINT "SaaSInvoice_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "SaaSOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaaSInvoice" ADD CONSTRAINT "SaaSInvoice_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "License" ADD CONSTRAINT "License_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "License" ADD CONSTRAINT "License_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "SaaSSubscription"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "License" ADD CONSTRAINT "License_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "License" ADD CONSTRAINT "License_planId_fkey" FOREIGN KEY ("planId") REFERENCES "SubscriptionPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "License" ADD CONSTRAINT "License_issuedById_fkey" FOREIGN KEY ("issuedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LicenseActivation" ADD CONSTRAINT "LicenseActivation_licenseId_fkey" FOREIGN KEY ("licenseId") REFERENCES "License"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LicenseTransfer" ADD CONSTRAINT "LicenseTransfer_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LicenseTransfer" ADD CONSTRAINT "LicenseTransfer_oldLicenseId_fkey" FOREIGN KEY ("oldLicenseId") REFERENCES "License"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LicenseTransfer" ADD CONSTRAINT "LicenseTransfer_newLicenseId_fkey" FOREIGN KEY ("newLicenseId") REFERENCES "License"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LicenseTransfer" ADD CONSTRAINT "LicenseTransfer_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "WhatsAppMessage" ADD CONSTRAINT "WhatsAppMessage_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "WhatsAppMessage" ADD CONSTRAINT "WhatsAppMessage_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "SaaSSubscription"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PlatformAuditLog" ADD CONSTRAINT "PlatformAuditLog_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Append-only enforcement on PlatformAuditLog
CREATE TRIGGER platform_audit_logs_append_only
BEFORE UPDATE OR DELETE ON "PlatformAuditLog"
FOR EACH ROW EXECUTE FUNCTION reject_append_only_change();
