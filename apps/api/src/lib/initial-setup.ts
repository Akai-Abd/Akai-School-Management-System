import argon2 from 'argon2';
import { z } from 'zod';
import { passwordSchema } from '@akai/contracts';
import { prisma } from '../db.js';

export const initialSetupSchema = z.object({
  schoolName: z.string().trim().min(2).max(160),
  schoolSlug: z.string().trim().toLowerCase().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(80),
  adminName: z.string().trim().min(2).max(160),
  adminEmail: z.string().trim().email().max(254).transform((v) => v.toLowerCase()),
  adminPassword: passwordSchema,
});

export type InitialSetupInput = z.infer<typeof initialSetupSchema>;

export class InitialSetupUnavailableError extends Error {
  status = 409;
  code = 'SETUP_ALREADY_COMPLETED';
  constructor() {
    super('Initial setup is only available on an empty database.');
  }
}

export async function isInitialSetupRequired(): Promise<boolean> {
  const [userCount, schoolCount] = await Promise.all([prisma.user.count(), prisma.school.count()]);
  return userCount === 0 && schoolCount === 0;
}

export async function createInitialSchool(data: InitialSetupInput) {
  if (!(await isInitialSetupRequired())) throw new InitialSetupUnavailableError();
  const passwordHash = await argon2.hash(data.adminPassword, {
    type: argon2.argon2id,
    memoryCost: 19_456,
    timeCost: 2,
    parallelism: 1,
  });

  return prisma.$transaction(async (tx) => {
    // Serialize concurrent first-run setup calls across requests or CLI invocations.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(72617469)`;
    const [userCount, schoolCount] = await Promise.all([tx.user.count(), tx.school.count()]);
    if (userCount || schoolCount) throw new InitialSetupUnavailableError();

    const school = await tx.school.create({ data: { name: data.schoolName, slug: data.schoolSlug } });
    const user = await tx.user.create({
      data: { name: data.adminName, email: data.adminEmail, passwordHash },
      select: { id: true, name: true, email: true, authVersion: true },
    });
    await tx.schoolMembership.create({ data: { schoolId: school.id, userId: user.id, role: 'school_admin' } });
    return { school, user };
  });
}
