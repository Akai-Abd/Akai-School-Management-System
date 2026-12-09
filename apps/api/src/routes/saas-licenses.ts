import { Router } from 'express';
import { z } from 'zod';
import { installationIdSchema } from '@akai/contracts';
import { prisma } from '../db.js';
import { encodeDeactivationProof, sha256Hex, verifyLicenseKey } from '../saas/license-crypto.js';
import { recordPlatformAudit } from '../saas/audit.js';

export const saasLicensesRouter = Router();

const activateSchema = z.object({
  licenseKey: z.string().trim().min(20).max(8000),
  installationId: installationIdSchema,
  appVersion: z.string().trim().max(40).optional(),
  machineLabel: z.string().trim().max(120).optional(),
});

const validateSchema = z.object({
  licenseKey: z.string().trim().min(20).max(8000),
  installationId: installationIdSchema.optional(),
});

saasLicensesRouter.post('/activate', async (req, res, next) => {
  try {
    const parsed = activateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Provide a valid license key and Installation ID.', requestId: res.locals.requestId });

    const verified = verifyLicenseKey(parsed.data.licenseKey);
    if (!verified.valid) return res.status(400).json({ code: 'INVALID_LICENSE', message: verified.reason, requestId: res.locals.requestId });
    if (verified.payload.installationId !== parsed.data.installationId) {
      return res.status(403).json({ code: 'INSTALLATION_MISMATCH', message: 'License key is bound to a different Installation ID.', requestId: res.locals.requestId });
    }

    const license = await prisma.license.findUnique({ where: { id: verified.payload.licenseId } });
    if (!license || license.licenseKeyHash !== sha256Hex(parsed.data.licenseKey)) {
      return res.status(404).json({ code: 'LICENSE_NOT_FOUND', message: 'License record not found.', requestId: res.locals.requestId });
    }
    if (license.status !== 'active') {
      return res.status(403).json({ code: 'LICENSE_INACTIVE', message: `License is ${license.status}.`, requestId: res.locals.requestId });
    }
    if (license.expiresAt.getTime() <= Date.now()) {
      return res.status(403).json({ code: 'LICENSE_EXPIRED', message: 'License has expired.', requestId: res.locals.requestId });
    }

    const activeCount = await prisma.licenseActivation.count({ where: { licenseId: license.id, deactivatedAt: null } });
    const existingSameMachine = await prisma.licenseActivation.findFirst({
      where: { licenseId: license.id, installationId: parsed.data.installationId, deactivatedAt: null },
    });

    if (!existingSameMachine && activeCount >= license.maxActivations) {
      return res.status(409).json({ code: 'ACTIVATION_LIMIT_REACHED', message: 'Maximum activations reached for this license.', requestId: res.locals.requestId });
    }

    const activation = existingSameMachine
      ? await prisma.licenseActivation.update({
          where: { id: existingSameMachine.id },
          data: { lastSeenAt: new Date(), appVersion: parsed.data.appVersion ?? existingSameMachine.appVersion, ipAddress: req.ip ?? null },
        })
      : await prisma.licenseActivation.create({
          data: {
            licenseId: license.id,
            installationId: parsed.data.installationId,
            appVersion: parsed.data.appVersion ?? null,
            machineLabel: parsed.data.machineLabel ?? null,
            ipAddress: req.ip ?? null,
          },
        });

    await recordPlatformAudit(prisma, {
      actorRole: 'client_app',
      action: 'license.activated',
      entityType: 'license',
      entityId: license.id,
      metadata: { installationId: parsed.data.installationId, activationId: activation.id },
      ipAddress: req.ip,
    });

    return res.json({
      active: true,
      licenseNumber: license.licenseNumber,
      expiresAt: license.expiresAt,
      payload: verified.payload,
      activationId: activation.id,
    });
  } catch (e) { return next(e); }
});

saasLicensesRouter.post('/validate', async (req, res, next) => {
  try {
    const parsed = validateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Provide a valid license key.', requestId: res.locals.requestId });

    const verified = verifyLicenseKey(parsed.data.licenseKey);
    if (!verified.valid) return res.json({ valid: false, reason: verified.reason });
    if (parsed.data.installationId && verified.payload.installationId !== parsed.data.installationId) {
      return res.json({ valid: false, reason: 'Installation ID mismatch.' });
    }

    const license = await prisma.license.findUnique({ where: { id: verified.payload.licenseId } });
    if (!license || license.licenseKeyHash !== sha256Hex(parsed.data.licenseKey)) {
      return res.json({ valid: false, reason: 'License not found in registry.' });
    }
    const notExpired = license.expiresAt.getTime() > Date.now();
    const valid = license.status === 'active' && notExpired;
    return res.json({
      valid,
      status: !notExpired && license.status === 'active' ? 'expired' : license.status,
      expiresAt: license.expiresAt,
      payload: verified.payload,
    });
  } catch (e) { return next(e); }
});

saasLicensesRouter.post('/deactivate', async (req, res, next) => {
  try {
    const parsed = validateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Provide a valid license key.', requestId: res.locals.requestId });

    const verified = verifyLicenseKey(parsed.data.licenseKey);
    if (!verified.valid) return res.status(400).json({ code: 'INVALID_LICENSE', message: verified.reason, requestId: res.locals.requestId });

    const license = await prisma.license.findUnique({ where: { id: verified.payload.licenseId } });
    if (!license || license.status !== 'active') {
      return res.status(404).json({ code: 'LICENSE_NOT_ACTIVE', message: 'Active license not found.', requestId: res.locals.requestId });
    }

    const deactivatedAt = new Date().toISOString();
    const deactivationCode = encodeDeactivationProof({
      type: 'deactivation',
      oldInstallationId: license.installationId,
      oldLicenseKey: license.licenseKey,
      deactivatedAt,
    });

    await prisma.licenseActivation.updateMany({
      where: { licenseId: license.id, deactivatedAt: null },
      data: { deactivatedAt: new Date(deactivatedAt) },
    });

    await recordPlatformAudit(prisma, {
      actorRole: 'client_app',
      action: 'license.deactivation_code_generated',
      entityType: 'license',
      entityId: license.id,
      metadata: { installationId: license.installationId },
      ipAddress: req.ip,
    });

    return res.json({ deactivationCode, deactivatedAt });
  } catch (e) { return next(e); }
});
