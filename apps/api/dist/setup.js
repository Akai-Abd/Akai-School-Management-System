import './load-env.js';
import argon2 from 'argon2';
import { z } from 'zod';
import { prisma } from './db.js';
const input = z.object({
    SETUP_SCHOOL_NAME: z.string().trim().min(2).max(160),
    SETUP_SCHOOL_SLUG: z.string().trim().toLowerCase().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(80),
    SETUP_ADMIN_NAME: z.string().trim().min(2).max(160),
    SETUP_ADMIN_EMAIL: z.string().trim().email().max(254).transform((v) => v.toLowerCase()),
    SETUP_ADMIN_PASSWORD: z.string().min(14).max(128),
}).safeParse(process.env);
if (!input.success) {
    console.error('Set SETUP_SCHOOL_NAME, SETUP_SCHOOL_SLUG, SETUP_ADMIN_NAME, SETUP_ADMIN_EMAIL and a 14+ character SETUP_ADMIN_PASSWORD.');
    process.exitCode = 1;
}
else {
    try {
        const userCount = await prisma.user.count();
        const schoolCount = await prisma.school.count();
        if (userCount || schoolCount)
            throw new Error('Initial setup is only available on an empty database.');
        const passwordHash = await argon2.hash(input.data.SETUP_ADMIN_PASSWORD, { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 });
        await prisma.$transaction(async (tx) => {
            const school = await tx.school.create({ data: { name: input.data.SETUP_SCHOOL_NAME, slug: input.data.SETUP_SCHOOL_SLUG } });
            const user = await tx.user.create({ data: { name: input.data.SETUP_ADMIN_NAME, email: input.data.SETUP_ADMIN_EMAIL, passwordHash } });
            await tx.schoolMembership.create({ data: { schoolId: school.id, userId: user.id, role: 'school_admin' } });
        });
        console.log('Initial school administrator created. Clear SETUP_ADMIN_PASSWORD from the environment now.');
    }
    catch (error) {
        console.error(error instanceof Error ? error.message : 'Initial setup failed.');
        process.exitCode = 1;
    }
    finally {
        await prisma.$disconnect();
    }
}
