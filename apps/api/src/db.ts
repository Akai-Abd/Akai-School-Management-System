import { PrismaClient, Prisma } from '@prisma/client';

export const prisma = new PrismaClient({
  log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  transactionOptions: { maxWait: 5_000, timeout: 20_000 },
});

/** All tenant reads and writes must run inside this transaction so Postgres RLS sees its tenant context. */
export async function forTenant<T>(schoolId: string, run: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.current_school_id', ${schoolId}, true)`;
    return run(tx);
  }, { maxWait: 5_000, timeout: 15_000 });
}
