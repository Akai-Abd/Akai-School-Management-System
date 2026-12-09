import './load-env.js';
import { prisma } from './db.js';
import { createInitialSchool, initialSetupSchema } from './lib/initial-setup.js';

const input = initialSetupSchema.safeParse({
  schoolName: process.env.SETUP_SCHOOL_NAME,
  schoolSlug: process.env.SETUP_SCHOOL_SLUG,
  adminName: process.env.SETUP_ADMIN_NAME,
  adminEmail: process.env.SETUP_ADMIN_EMAIL,
  adminPassword: process.env.SETUP_ADMIN_PASSWORD,
});

if (!input.success) {
  console.error('Set SETUP_SCHOOL_NAME, SETUP_SCHOOL_SLUG, SETUP_ADMIN_NAME, SETUP_ADMIN_EMAIL and a 14+ character SETUP_ADMIN_PASSWORD.');
  process.exitCode = 1;
} else {
  try {
    await createInitialSchool(input.data);
    console.log('Initial school administrator created. Clear SETUP_ADMIN_PASSWORD from the environment now.');
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Initial setup failed.');
    process.exitCode = 1;
  } finally { await prisma.$disconnect(); }
}
