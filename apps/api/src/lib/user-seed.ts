import argon2 from 'argon2';
import { z } from 'zod';
import { passwordSchema, whatsappPhoneSchema } from '@akai/contracts';
import { prisma } from '../db.js';
import { ensurePlatformDefaults } from '../saas/platform-seed.js';

export const seedUserSchema = z.object({
  email: z.string().trim().email().max(254).transform((v) => v.toLowerCase()),
  password: passwordSchema,
  name: z.string().trim().min(2).max(160).default('Akai Admin'),
  role: z.enum(['school_admin', 'customer', 'super_admin']).default('school_admin'),
  schoolName: z.string().trim().min(2).max(160).default('Akai School'),
  schoolSlug: z.string().trim().toLowerCase().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(80).optional(),
  whatsappNumber: whatsappPhoneSchema.optional(),
}).superRefine((data, ctx) => {
  if (data.role === 'customer' && !data.whatsappNumber) {
    ctx.addIssue({ code: 'custom', message: 'USER_WHATSAPP is required for customer accounts.', path: ['whatsappNumber'] });
  }
});

export type SeedUserInput = z.infer<typeof seedUserSchema>;

/** Create or reset a user account (and its school membership or customer profile) on any database. */
export async function upsertSeedUser(data: SeedUserInput) {
  const passwordHash = await argon2.hash(data.password, {
    type: argon2.argon2id,
    memoryCost: 19_456,
    timeCost: 2,
    parallelism: 1,
  });

  return prisma.$transaction(async (tx) => {
    const user = await tx.user.upsert({
      where: { email: data.email },
      create: {
        name: data.name,
        email: data.email,
        passwordHash,
        status: 'active',
        platformRole: data.role === 'school_admin' ? null : data.role,
      },
      update: {
        name: data.name,
        passwordHash,
        status: 'active',
        authVersion: { increment: 1 },
        ...(data.role === 'school_admin' ? {} : { platformRole: data.role }),
      },
      select: { id: true, email: true, name: true, platformRole: true },
    });

    if (data.role === 'school_admin') {
      const existingSchool = data.schoolSlug
        ? await tx.school.findUnique({ where: { slug: data.schoolSlug } })
        : await tx.school.findFirst({ where: { status: 'active' }, orderBy: { createdAt: 'asc' } });
      const school = existingSchool ?? await tx.school.create({
        data: { name: data.schoolName, slug: data.schoolSlug ?? 'akai-school' },
      });
      await tx.schoolMembership.upsert({
        where: { userId_schoolId_role: { userId: user.id, schoolId: school.id, role: 'school_admin' } },
        create: { userId: user.id, schoolId: school.id, role: 'school_admin', active: true },
        update: { active: true },
      });
      return { user, role: data.role, schoolId: school.id };
    }

    if (data.role === 'customer') {
      await ensurePlatformDefaults(tx);
      await tx.customer.upsert({
        where: { userId: user.id },
        create: {
          userId: user.id,
          companyOrSchoolName: data.schoolName,
          whatsappNumber: data.whatsappNumber!,
          status: 'active',
        },
        update: {
          companyOrSchoolName: data.schoolName,
          whatsappNumber: data.whatsappNumber!,
          status: 'active',
        },
      });
    }

    return { user, role: data.role, schoolId: null };
  });
}
