'use server'

import { prisma, serialize } from '@/lib/prisma'
import { revalidatePath } from 'next/cache'
import type { BudgetBucket } from '@prisma/client'
import { GroupedCategories } from '@/types/finance'
import { getCurrentUserId } from './auth'
import { newCategoryDefaults } from '@/lib/finance/budget-buckets'
import { countUncategorizedTransactions, listCategories } from '@/lib/finance/queries'
import {
  createCategory as createCategoryFor,
  deleteCategory as deleteCategoryFor,
  updateCategory as updateCategoryFor,
} from '@/lib/finance/mutations'

/**
 * Get all categories grouped by type
 */
export async function getCategories(): Promise<GroupedCategories> {
  const userId = await getCurrentUserId()

  const categories = await listCategories(userId)

  return serialize({
    INCOME: categories.filter((c) => c.type === 'INCOME'),
    FIXED: categories.filter((c) => c.type === 'FIXED'),
    INVESTMENT: categories.filter((c) => c.type === 'INVESTMENT'),
    PERSONAL: categories.filter((c) => c.type === 'PERSONAL'),
    TRANSFER: categories.filter((c) => c.type === 'TRANSFER'),
  })
}

/**
 * Get all categories (flat list with transaction counts)
 */
export async function getCategoriesWithCounts() {
  const userId = await getCurrentUserId()

  const categories = await prisma.category.findMany({
    where: { userId },
    include: {
      // How it is budgeted decides whether its amounts move on a delete.
      group: { select: { budgetLevel: true } },
      _count: {
        select: { transactions: true },
      },
    },
    orderBy: [{ type: 'asc' }, { sortOrder: 'asc' }],
  })

  return serialize(categories)
}

/**
 * Create a new category. Delegates to lib/finance/mutations.ts createCategory,
 * shared with the finance API. A refusal is returned, not thrown, so the screen
 * can show its reason.
 *
 * `bucket` is the Budget bucket picked on the screen, null for Automatic.
 * newCategoryDefaults makes Automatic follow the type: a Fixed category lands
 * in Fixed and an Investment one in Build.
 */
export async function createCategory(data: {
  name: string
  type: 'INCOME' | 'FIXED' | 'INVESTMENT' | 'PERSONAL' | 'TRANSFER'
  bucket?: BudgetBucket | null
  sortOrder?: number
}) {
  const userId = await getCurrentUserId()
  const result = await createCategoryFor(
    userId,
    { ...data, ...newCategoryDefaults(data.type, data.bucket ?? null) },
    'web'
  )
  if (!result.ok) return { success: false as const, code: result.code, error: result.error }

  revalidatePath('/settings/categories')
  revalidatePath('/finance')
  return { success: true as const }
}

/**
 * Update a category. Delegates to lib/finance/mutations.ts updateCategory. A
 * refusal is returned, as in createCategory.
 */
export async function updateCategory(
  id: string,
  data: {
    name?: string
    /** The Budget bucket; null sets it back to Automatic. */
    bucket?: BudgetBucket | null
    sortOrder?: number
    isActive?: boolean
  }
) {
  const userId = await getCurrentUserId()
  const result = await updateCategoryFor(userId, id, data, 'web')
  if (!result.ok) return { success: false as const, code: result.code, error: result.error }

  revalidatePath('/settings/categories')
  revalidatePath('/finance')
  return { success: true as const }
}

/**
 * Delete a category. Transactions that use it move to `moveToId`, with its
 * rules, budgets and recurring items (lib/finance/mutations.ts deleteCategory).
 * A failure is returned, not thrown, so the screen can show its reason.
 */
export async function deleteCategory(id: string, moveToId: string | null) {
  const userId = await getCurrentUserId()
  const result = await deleteCategoryFor(userId, id, moveToId, 'web')
  if (!result.ok) return { success: false as const, error: result.error }

  revalidatePath('/settings/categories')
  revalidatePath('/finance')
  return { success: true as const }
}

/**
 * Get uncategorized transaction count
 *
 * Delegates to lib/finance/queries.ts countUncategorizedTransactions — one
 * implementation, shared with the finance API.
 */
export async function getUncategorizedCount(month?: string): Promise<number> {
  const userId = await getCurrentUserId()
  return countUncategorizedTransactions(userId, month)
}
