'use server'

import { readTimeZone } from '@/lib/finance/user-settings'
import { prisma } from '@/lib/prisma'
import { revalidatePath } from 'next/cache'
import { NWSnapshotInput } from '@/types/finance'
import { getCurrentUserId } from './auth'
import { getNetWorthHistory } from '@/lib/finance/queries'
import { Prisma } from '@prisma/client'
import { balanceLock, monthInZone } from '@/lib/finance/snapshot-months'
import { writeMonthBalances } from '@/lib/finance/month-balances'
import { withMonthBalanceLock } from '@/lib/finance/month-lock'

/**
 * A month's balances lock once its monthly review is marked reviewed (the
 * review saved figures built on them); reopening the review unlocks them.
 * Call inside withMonthBalanceLock so the check and the writes after it are
 * atomic with marking the review.
 */
async function assertBalancesEditable(tx: Prisma.TransactionClient, userId: string, month: string) {
  const review = /^\d{4}-\d{2}$/.test(month)
    ? await tx.monthlyReview.findUnique({
        where: { userId_month: { userId, month: new Date(`${month}-01T00:00:00.000Z`) } },
        select: { status: true },
      })
    : null
  const thisMonth = monthInZone(new Date(), await readTimeZone(userId, tx))
  const lock = balanceLock(month, thisMonth, review?.status === 'REVIEWED')
  if (lock === 'reviewed') {
    throw new Error('This month is reviewed. Reopen its review to change its balances.')
  }
  if (lock) throw new Error('Balances for this month cannot be changed')
}

/**
 * Save net worth snapshots for a month
 */
export async function saveNWSnapshots(month: string, snapshots: NWSnapshotInput[]) {
  const userId = await getCurrentUserId()

  // Ownership pre-flight: only allow snapshots for accounts the user owns
  const accountIds = snapshots.map((s) => s.accountId)
  const ownedAccounts = await prisma.account.findMany({
    where: { id: { in: accountIds }, userId },
    select: { id: true },
  })
  const ownedIds = new Set(ownedAccounts.map((a) => a.id))
  const validSnapshots = snapshots.filter((s) => ownedIds.has(s.accountId))
  if (validSnapshots.length === 0) throw new Error('No valid accounts')

  await withMonthBalanceLock(prisma, userId, month, async (tx) => {
    await assertBalancesEditable(tx, userId, month)
    await writeMonthBalances(tx, userId, month, validSnapshots, 'save_month_balances', {
      skipUnchanged: true,
    })
  })

  revalidatePath('/finance/net-worth')
  return { success: true }
}

/**
 * Get net worth history
 *
 * Delegates to lib/finance/queries.ts getNetWorthHistory — one implementation,
 * shared with the finance API.
 */
export async function getNWHistory(months?: number) {
  const userId = await getCurrentUserId()
  return getNetWorthHistory(userId, months)
}
