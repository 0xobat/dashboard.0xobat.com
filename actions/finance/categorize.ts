'use server'

import { prisma } from '@/lib/prisma'
import { getCurrentUserId } from './auth'
import { revalidatePath } from 'next/cache'
import { applyCategoriserResults } from '@/lib/finance/mutations'
import { countedInReports } from '@/lib/finance/queries'
import { categorizeTransactionsForPlaid } from '@/lib/plaid/categories'

export async function categorizeUncategorized(month: string) {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error('Invalid month format')
  const userId = await getCurrentUserId()

  const [year, monthNum] = month.split('-').map(Number)
  if (!year || !monthNum) {
    throw new Error('Invalid month format. Expected YYYY-MM')
  }

  const startDate = new Date(year, monthNum - 1, 1)
  const endDate = new Date(year, monthNum, 0) // Last day of month

  const uncategorized = await prisma.transaction.findMany({
    where: {
      userId,
      ...countedInReports(),
      date: { gte: startDate, lte: endDate },
      categoryId: null,
      isExcluded: false,
      isTransfer: false,
    },
  })

  if (uncategorized.length === 0) return { categorized: 0, remaining: 0 }

  // The Plaid categorization pipeline (rules -> PFC -> AI)
  const inputs = uncategorized.map((t) => ({
    description: t.description,
    originalDescription: t.originalDescription ?? t.description,
    amount: Number(t.amount),
    accountId: t.accountId,
  }))

  const results = await categorizeTransactionsForPlaid(inputs, userId)

  const filed = uncategorized.flatMap(({ id }, i) => {
    const r = results[i]
    if (!r?.categoryId) return []
    const { categoryId, isTransfer, categorySource } = r
    return [{ id, categoryId, isTransfer, categorySource }]
  })
  // Rows the user dealt with while this ran are skipped, not overwritten.
  const categorized = await applyCategoriserResults(userId, filed, 'web')

  revalidatePath('/finance')
  revalidatePath('/finance/transactions')

  return { categorized, remaining: uncategorized.length - filed.length }
}
