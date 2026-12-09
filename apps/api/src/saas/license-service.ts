import { randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';
import {
  computeTransferExpiry,
  parseAndVerifyDeactivationProof,
  signLicensePayload,
} from './license-crypto.js';
import { recordPlatformAudit } from './audit.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export function makeLicenseNumber(now = new Date()): string {
  const ym = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  return `LIC-${ym}-${randomBytes(3).toString('hex').toUpperCase()}`;
}

export async function issueLicenseInTx(
  tx: Prisma.TransactionClient,
  params: {
    customerId: string;
    subscriptionId: string;
    installationId: string;
    planId: string;
    issueType: 'initial' | 'renewal' | 'transfer' | 'replacement' | 'manual';
    issuedById?: string | null;
    actorRole?: string;
    customExpiresAt?: Date;
    reason?: string;
    ipAddress?: string | null;
  },
) {
  const [subscription, plan] = await Promise.all([
    tx.saaSSubscription.findUniqueOrThrow({
      where: { id: params.subscriptionId },
      include: { product: true },
    }),
    tx.subscriptionPlan.findUniqueOrThrow({ where: { id: params.planId } }),
  ]);

  if (subscription.customerId !== params.customerId) {
    throw Object.assign(new Error('Subscription does not belong to this customer.'), { status: 403, code: 'FORBIDDEN' });
  }

  const normalizedInstallId = params.installationId.trim().toUpperCase();
  const now = new Date();
  let expiresAt = params.customExpiresAt;
  if (!expiresAt) {
    // On renewal, extend from current expiry if still in the future.
    const baseMs =
      params.issueType === 'renewal' && subscription.expiresAt && subscription.expiresAt.getTime() > now.getTime()
        ? subscription.expiresAt.getTime()
        : now.getTime();
    expiresAt = new Date(baseMs + plan.durationDays * DAY_MS);
  }
  if (expiresAt.getTime() <= now.getTime()) {
    throw Object.assign(new Error('License expiry must be in the future.'), { status: 400, code: 'INVALID_EXPIRY' });
  }

  // Supersede previous active licenses for this same subscription + installationId when renewing/replacing.
  if (params.issueType === 'renewal' || params.issueType === 'replacement') {
    await tx.license.updateMany({
      where: { subscriptionId: subscription.id, status: 'active' },
      data: { status: 'superseded' },
    });
  }

  const licenseId = crypto.randomUUID();
  const licenseNumber = makeLicenseNumber(now);
  const features = Array.isArray(plan.features) ? plan.features.map(String) : [];

  const signed = signLicensePayload({
    licenseId,
    licenseNumber,
    productCode: subscription.product.code,
    installationId: normalizedInstallId,
    planCode: plan.code,
    planName: plan.name,
    maxActivations: plan.maxActivations,
    features,
    issuedAt: now.toISOString(),
    expiresAt: expiresAt.toISOString(),
  });

  const license = await tx.license.create({
    data: {
      id: licenseId,
      licenseNumber,
      customerId: params.customerId,
      subscriptionId: subscription.id,
      productId: subscription.productId,
      planId: plan.id,
      installationId: normalizedInstallId,
      keyId: signed.keyId,
      nonce: signed.nonce,
      payloadJson: signed.payload as unknown as Prisma.InputJsonValue,
      signature: signed.signature,
      licenseKey: signed.licenseKey,
      licenseKeyHash: signed.licenseKeyHash,
      issuedAt: now,
      expiresAt,
      status: 'active',
      issueType: params.issueType,
      maxActivations: plan.maxActivations,
      issuedById: params.issuedById ?? null,
    },
  });

  await tx.licenseActivation.create({
    data: {
      licenseId: license.id,
      installationId: normalizedInstallId,
      activatedAt: now,
      lastSeenAt: now,
    },
  });

  await tx.saaSSubscription.update({
    where: { id: subscription.id },
    data: {
      planId: plan.id,
      status: 'active',
      pendingInstallId: null,
      startsAt: subscription.startsAt ?? now,
      expiresAt,
      lastReminderStage: 'none',
    },
  });

  await recordPlatformAudit(tx, {
    actorId: params.issuedById ?? null,
    actorRole: params.actorRole ?? 'system',
    action: `license.issued_${params.issueType}`,
    entityType: 'license',
    entityId: license.id,
    metadata: {
      licenseNumber,
      installationId: normalizedInstallId,
      planCode: plan.code,
      expiresAt: expiresAt.toISOString(),
      ...(params.reason ? { reason: params.reason } : {}),
    },
    ipAddress: params.ipAddress ?? null,
  });

  return license;
}

export async function executeLicenseTransferInTx(
  tx: Prisma.TransactionClient,
  params: {
    deactivationCode: string;
    newInstallationId: string;
    policy: 'keep_expiry' | 'reset_from_transfer';
    customerId?: string;
    approvedById?: string | null;
    actorRole?: string;
    requestedVia: 'whatsapp' | 'portal' | 'admin';
    reason?: string;
    autoApprove: boolean;
    ipAddress?: string | null;
  },
) {
  const verified = parseAndVerifyDeactivationProof(params.deactivationCode);
  if (!verified.valid) {
    throw Object.assign(new Error(verified.reason), { status: 400, code: 'INVALID_DEACTIVATION_CODE' });
  }

  const oldLicense = await tx.license.findUnique({
    where: { id: verified.oldPayload.licenseId },
  });
  if (!oldLicense) {
    throw Object.assign(new Error('Original license was not found.'), { status: 404, code: 'LICENSE_NOT_FOUND' });
  }
  if (params.customerId && oldLicense.customerId !== params.customerId) {
    throw Object.assign(new Error('You do not own this license.'), { status: 403, code: 'FORBIDDEN' });
  }
  if (oldLicense.status !== 'active') {
    throw Object.assign(new Error(`License cannot be transferred (current status: ${oldLicense.status}).`), { status: 409, code: 'LICENSE_NOT_ACTIVE' });
  }

  const reused = await tx.licenseTransfer.findUnique({ where: { deactivationCodeHash: verified.codeHash } });
  if (reused) {
    throw Object.assign(new Error('This deactivation code has already been used.'), { status: 409, code: 'DEACTIVATION_ALREADY_USED' });
  }

  const newInstallId = params.newInstallationId.trim().toUpperCase();
  const deactivatedAt = new Date(verified.proof.deactivatedAt);
  const expiryResult = computeTransferExpiry(
    oldLicense.expiresAt,
    params.policy,
    Number.isNaN(deactivatedAt.getTime()) ? undefined : deactivatedAt,
  );
  if (!expiryResult.ok) {
    throw Object.assign(new Error(expiryResult.reason), { status: 422, code: 'TRANSFER_EXPIRED' });
  }

  if (!params.autoApprove) {
    const transfer = await tx.licenseTransfer.create({
      data: {
        customerId: oldLicense.customerId,
        oldLicenseId: oldLicense.id,
        oldInstallationId: oldLicense.installationId,
        newInstallationId: newInstallId,
        deactivationCodeHash: verified.codeHash,
        policy: params.policy,
        status: 'requested',
        requestedVia: params.requestedVia,
        reason: params.reason ?? null,
      },
    });
    await recordPlatformAudit(tx, {
      actorId: params.approvedById ?? null,
      actorRole: params.actorRole ?? 'customer',
      action: 'license.transfer_requested',
      entityType: 'license_transfer',
      entityId: transfer.id,
      metadata: { oldLicenseId: oldLicense.id, oldInstallationId: oldLicense.installationId, newInstallationId: newInstallId },
      ipAddress: params.ipAddress ?? null,
    });
    return { transfer, newLicense: null };
  }

  await tx.license.update({
    where: { id: oldLicense.id },
    data: { status: 'transferred' },
  });
  await tx.licenseActivation.updateMany({
    where: { licenseId: oldLicense.id, deactivatedAt: null },
    data: { deactivatedAt: new Date(), deactivationCodeHash: verified.codeHash },
  });

  const newLicense = await issueLicenseInTx(tx, {
    customerId: oldLicense.customerId,
    subscriptionId: oldLicense.subscriptionId,
    installationId: newInstallId,
    planId: oldLicense.planId,
    issueType: 'transfer',
    issuedById: params.approvedById ?? null,
    actorRole: params.actorRole ?? 'super_admin',
    customExpiresAt: expiryResult.newExpiresAt,
    reason: params.reason || `Transferred from ${oldLicense.installationId} (${params.policy})`,
    ipAddress: params.ipAddress ?? null,
  });

  const transfer = await tx.licenseTransfer.create({
    data: {
      customerId: oldLicense.customerId,
      oldLicenseId: oldLicense.id,
      newLicenseId: newLicense.id,
      oldInstallationId: oldLicense.installationId,
      newInstallationId: newInstallId,
      deactivationCodeHash: verified.codeHash,
      policy: params.policy,
      status: 'completed',
      requestedVia: params.requestedVia,
      approvedById: params.approvedById ?? null,
      reason: params.reason ?? null,
    },
  });

  return { transfer, newLicense };
}
