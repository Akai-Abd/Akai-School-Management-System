import { Prisma } from '@prisma/client';
import { prisma } from '../db.js';

type AuditClient = Prisma.TransactionClient | typeof prisma;

export async function recordPlatformAudit(
  db: AuditClient,
  entry: {
    actorId?: string | null | undefined;
    actorRole?: string | undefined;
    action: string;
    entityType: string;
    entityId: string;
    metadata?: Record<string, unknown> | undefined;
    ipAddress?: string | null | undefined;
  },
) {
  await db.platformAuditLog.create({
    data: {
      actorId: entry.actorId ?? null,
      actorRole: entry.actorRole ?? 'system',
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      metadata: (entry.metadata ?? {}) as Prisma.InputJsonValue,
      ipAddress: entry.ipAddress ?? null,
    },
  });
}
