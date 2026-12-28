import type { Prisma } from '@prisma/client'
import { recordAudit } from '@/lib/finance/audit'

export interface MonthBalance {
  accountId: string
  balance: Prisma.Decimal | number
  notes?: string | null
}

/**
 * Writes month-end balances from the web screens and records what they
 * replaced. Call inside withMonthBalanceLock, after checking that the month can
 * be edited; the caller has checked who owns the accounts.
 *
 * With `skipUnchanged` an unchanged balance is left alone, so a month close's
 * snapshot keeps its note and time. A changed one is a hand entry, and loses
 * the note: the next close keeps it as a correction (isHandCorrection).
 */
export async function writeMonthBalances(
  tx: Prisma.TransactionClient,
  userId: string,
  month: string,
  balances: readonly MonthBalance[],
  tool: string,
  { skipUnchanged }: { skipUnchanged: boolean }
): Promise<void> {
  const existing = await tx.nWSnapshot.findMany({
    where: { userId, month, accountId: { in: balances.map((b) => b.accountId) } },
    select: { accountId: true, balance: true, notes: true },
  })
  const saved = new Map(existing.map((s) => [s.accountId, s]))
  const changed = balances.filter(
    (b) => !(skipUnchanged && saved.get(b.accountId)?.balance.equals(b.balance))
  )
  if (changed.length === 0) return

  for (const { accountId, balance, notes } of changed) {
    await tx.nWSnapshot.upsert({
      where: { accountId_month: { accountId, month } },
      update: { balance, notes: notes ?? null },
      create: { userId, accountId, month, balance, notes: notes ?? null },
    })
  }
  await recordAudit(tx, {
    userId,
    actor: 'web',
    tool,
    entityType: 'month_balances',
    entityId: month,
    before: {
      balances: changed.map(({ accountId }) => ({
        accountId,
        balance: saved.get(accountId)?.balance ?? null,
        notes: saved.get(accountId)?.notes ?? null,
      })),
    },
    after: {
      balances: changed.map(({ accountId, balance, notes }) => ({
        accountId,
        balance,
        notes: notes ?? null,
      })),
    },
  })
}
