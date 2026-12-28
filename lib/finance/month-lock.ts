import type { Prisma } from '@prisma/client'

/**
 * One lock per user and month, shared by every month-end balance write and
 * by marking or reopening that month's review. Without it a balance save
 * could pass its "not reviewed" check, pause, and land after the review
 * saved figures built on the old balances.
 *
 * The lock is a Postgres transaction-scoped advisory lock, so it is released
 * when the transaction commits or rolls back (and works through a
 * transaction-mode pooler). Pinned by tests/unit/month-lock.spec.ts.
 */

/** The advisory lock key for a user's month (YYYY-MM). */
export function monthBalanceLockKey(userId: string, month: string): string {
  return `month-balances:${userId}:${month}`
}

/** The slice of PrismaClient this needs, so a test can pass a fake. */
export interface TransactionRunner {
  $transaction<T>(
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
    options?: { timeout?: number; maxWait?: number }
  ): Promise<T>
}

/**
 * Run `fn` in a transaction that first takes the month's lock. Everything
 * `fn` checks and writes through `tx` is atomic with other holders of the
 * same lock.
 */
export async function withMonthBalanceLock<T>(
  db: TransactionRunner,
  userId: string,
  month: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  options: { timeout?: number } = {}
): Promise<T> {
  return withMonthBalanceLocks(db, userId, [month], fn, options)
}

/**
 * The same, holding several months' locks. They are taken oldest first, so two
 * holders can never wait for each other.
 */
export async function withMonthBalanceLocks<T>(
  db: TransactionRunner,
  userId: string,
  months: readonly string[],
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  options: { timeout?: number } = {}
): Promise<T> {
  return db.$transaction(
    async (tx) => {
      for (const month of [...months].sort()) {
        const key = monthBalanceLockKey(userId, month)
        // pg_advisory_xact_lock returns void, which $queryRaw cannot read back.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`
      }
      return fn(tx)
    },
    { maxWait: 10_000, timeout: options.timeout ?? 15_000 }
  )
}
