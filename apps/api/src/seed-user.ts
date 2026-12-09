import './load-env.js';
import { prisma } from './db.js';
import { seedUserSchema, upsertSeedUser } from './lib/user-seed.js';

const input = seedUserSchema.safeParse({
  email: process.env.USER_EMAIL,
  password: process.env.USER_PASSWORD,
  name: process.env.USER_NAME || undefined,
  role: process.env.USER_ROLE || undefined,
  schoolName: process.env.USER_SCHOOL_NAME || undefined,
  schoolSlug: process.env.USER_SCHOOL_SLUG || undefined,
  whatsappNumber: process.env.USER_WHATSAPP || undefined,
});

if (!input.success) {
  console.error('Set USER_EMAIL and an 8+ character USER_PASSWORD (optional: USER_NAME, USER_ROLE=school_admin|customer|super_admin, USER_SCHOOL_NAME, USER_SCHOOL_SLUG, USER_WHATSAPP).');
  process.exitCode = 1;
} else {
  try {
    const result = await upsertSeedUser(input.data);
    console.log(`Account ready: ${result.user.email} (${result.role}).`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Account setup failed.');
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}
