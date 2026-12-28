import { prisma } from '@/lib/prisma'
import {
  applyCategorizationRules,
  categorizeWithAI,
  type RuleInput,
} from '@/lib/finance/categorizer'
import { activeCategoryById, pfcFallbackCategoryId } from '@/lib/finance/category-resolve'
import type { CategoryType } from '@prisma/client'
import { ParsedTransaction } from '@/types/finance'
import type { CategoryResult } from '@/lib/plaid/sync-category'

const TRANSFER_PFC_CATEGORIES = new Set(['TRANSFER_IN', 'TRANSFER_OUT'])

interface PlaidTransactionInput {
  description: string
  /** Statement text, for STATEMENT rules; defaults to `description`. */
  originalDescription?: string
  plaidCategory?: string
  /** Signed app amount (money out negative), for amount conditions. */
  amount?: number
  /** The app account the row lands in, for account-specific rules. */
  accountId?: string
}

/**
 * Convert a Plaid transaction input to a ParsedTransaction for reuse
 * with the existing categorization pipeline.
 */
function toParsedTransaction(input: PlaidTransactionInput): RuleInput {
  return {
    accountId: input.accountId,
    date: new Date(),
    description: input.description,
    originalDescription: input.originalDescription ?? input.description,
    amount: input.amount ?? 0,
    isTransfer: false,
    isDuplicate: false,
    isExcluded: false,
  }
}

/** What the categoriser reads: the user's categories, rules and the AI. */
export interface CategorizeDeps {
  /** Every category, hidden ones included: category-resolve decides what may be assigned. */
  categories: Array<{ id: string; name: string; type: CategoryType; isActive: boolean }>
  /** Rule matches (applyCategorizationRules): each row with its suggestedCategoryId. */
  applyRules: (
    parsed: RuleInput[]
  ) => Promise<Array<RuleInput & { suggestedCategoryId?: string | null }>>
  /** The AI's answers (categorizeWithAI), one per row. */
  ai: (parsed: ParsedTransaction[]) => Promise<Array<{ categoryId?: string | null } | undefined>>
}

/**
 * Categorize an array of Plaid transactions using the three-tier pipeline:
 * 1. CategorizationRule table (highest priority)
 * 2. PFC v2 default mapping (medium priority)
 * 3. AI fallback (lowest priority)
 *
 * Returns an array of the same length with categoryId, isTransfer and who
 * filed it (categorySource) for each. `options.ai: false` skips step 3, for a
 * caller that only takes a rule's answer.
 */
export async function categorizeTransactionsForPlaid(
  transactions: PlaidTransactionInput[],
  userId: string,
  options: { ai?: boolean } = {}
): Promise<CategoryResult[]> {
  if (transactions.length === 0) return []
  const categories = await prisma.category.findMany({
    where: { userId },
    select: { id: true, name: true, type: true, isActive: true },
  })
  return categorizeWith(
    transactions,
    {
      categories,
      applyRules: (parsed) => applyCategorizationRules(parsed, userId),
      ai: (parsed) => categorizeWithAI(parsed, userId),
    },
    options
  )
}

/** categorizeTransactionsForPlaid's pipeline, with what it reads passed in. */
export async function categorizeWith(
  transactions: PlaidTransactionInput[],
  deps: CategorizeDeps,
  options: { ai?: boolean } = {}
): Promise<CategoryResult[]> {
  if (transactions.length === 0) return []
  const userCategories = deps.categories

  // The Transfer category, matched the same way lib/finance/mutations.ts does.
  const transferCategoryId =
    userCategories.find((c) => c.name === 'Transfer' && c.type === 'TRANSFER' && c.isActive)?.id ??
    null

  /**
   * `isTransfer` must reflect BOTH signals, because either one alone is wrong.
   *
   * It used to be derived from the Plaid PFC code only, computed once and carried
   * through every branch unchanged — so whenever a rule or the AI assigned a
   * category the PFC didn't predict, the two disagreed. Since every total filters
   * on `isTransfer` and not on the category, a row categorized "Transfer" by the
   * AI stayed in the totals.
   *
   * For a guess (Plaid's mapping or the AI) the PFC flag still stands: OR keeps
   * the row out of totals when either signal says transfer.
   */
  const deriveIsTransfer = (pfcSaysTransfer: boolean, categoryId: string | null): boolean =>
    pfcSaysTransfer || (categoryId !== null && categoryId === transferCategoryId)

  /**
   * A rule is the user's own choice, so it outranks Plaid's label. Plaid marks
   * every Interac e-transfer TRANSFER_OUT, including rent sent to a landlord;
   * when a rule files such a row into a spending or income category the
   * PFC flag used to keep it out of the budget, so rent showed as $0. The flag
   * now survives only when the rule's category is itself a money-movement one
   * (TRANSFER or INVESTMENT).
   */
  const ruleIsTransfer = (pfcSaysTransfer: boolean, categoryId: string): boolean => {
    if (categoryId === transferCategoryId) return true
    const type = userCategories.find((c) => c.id === categoryId)?.type
    return pfcSaysTransfer && (type === 'TRANSFER' || type === 'INVESTMENT')
  }

  // --- Step 1: Apply categorization rules ---
  const parsed = transactions.map(toParsedTransaction)
  const withRules = await deps.applyRules(parsed)

  // Build initial results from rule matches
  const results: CategoryResult[] = withRules.map((t, i) => {
    const tx = transactions[i]!
    const pfcSaysTransfer = TRANSFER_PFC_CATEGORIES.has(tx.plaidCategory ?? '')

    const ruleCategoryId = activeCategoryById(userCategories, t.suggestedCategoryId)
    if (ruleCategoryId) {
      return {
        categoryId: ruleCategoryId,
        isTransfer: ruleIsTransfer(pfcSaysTransfer, ruleCategoryId),
        categorySource: 'RULE',
      }
    }

    return { categoryId: null, isTransfer: pfcSaysTransfer, categorySource: null }
  })

  // --- Step 2: PFC v2 mapping for unmatched transactions ---
  const needsAIIndices: number[] = []

  for (let i = 0; i < results.length; i++) {
    const result = results[i]!
    if (result.categoryId !== null) continue

    // Only a current, active category; a PFC with no clear target goes on to the AI.
    const fallbackId = pfcFallbackCategoryId(userCategories, transactions[i]!.plaidCategory)
    if (fallbackId) {
      results[i] = {
        categoryId: fallbackId,
        isTransfer: deriveIsTransfer(result.isTransfer, fallbackId),
        categorySource: 'IMPORT',
      }
      continue
    }

    // Still unmatched -- needs AI
    needsAIIndices.push(i)
  }

  // --- Step 3: AI fallback for remaining ---
  if (needsAIIndices.length > 0 && options.ai !== false) {
    const aiInputs: ParsedTransaction[] = needsAIIndices.map((i) => parsed[i]!)
    const aiResults = await deps.ai(aiInputs)

    for (let j = 0; j < needsAIIndices.length; j++) {
      const idx = needsAIIndices[j]!
      const aiResult = aiResults[j]

      const aiCategoryId = activeCategoryById(userCategories, aiResult?.categoryId)
      if (aiCategoryId) {
        results[idx] = {
          categoryId: aiCategoryId,
          // The branch that produced all 7 known bad rows: the AI picked
          // "Transfer" while the PFC code said otherwise, and this line kept
          // the PFC's answer.
          isTransfer: deriveIsTransfer(results[idx]!.isTransfer, aiCategoryId),
          categorySource: 'AI',
        }
      }
      // If AI also fails, categoryId stays null (step 4: uncategorized)
    }
  }

  return results
}
