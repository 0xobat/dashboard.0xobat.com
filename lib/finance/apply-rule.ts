import type { CategorySource, CategoryType, Prisma } from '@prisma/client'
import {
  firstMatchingRule,
  matchRule,
  type MatchableRow,
  type MatchableRule,
} from '../import/rules'
import { PAIRED_FLAG } from '../import/pipeline'

export interface PastRow extends MatchableRow {
  id: string
  categoryId: string | null
  categorySource: CategorySource | null
  reviewFlags?: readonly string[]
}

/**
 * The category fields a hand edit writes. Marking the row `USER` is what keeps
 * "apply to past transactions" (and any later rule run) from overwriting it;
 * clearing the category clears the marker too.
 */
export function handSetCategory(categoryId: string | null): {
  categoryId: string | null
  categorySource: CategorySource | null
} {
  return { categoryId, categorySource: categoryId === null ? null : 'USER' }
}

/**
 * The write for a hand toggle of the transfer flag: on files the row under the
 * Transfer category, off clears it. Either way it is a hand-set category
 * (handSetCategory), so a rule run never undoes the toggle.
 */
export function handToggleTransfer(
  on: boolean,
  transferCategoryId: string | null
): { isTransfer: boolean; categoryId: string | null; categorySource: CategorySource | null } {
  return { isTransfer: on, ...handSetCategory(on ? transferCategoryId : null) }
}

/**
 * Whether a rule may replace a row's category. A hand-set category (`USER`)
 * never goes. Neither does a category with no marker: rows categorised before
 * `categorySource` existed, including hand-picked ones and live Plaid rows,
 * carry a null marker, so it is not permission to replace them. Only an empty
 * row, or one a rule, the import or the AI filed, is fair game.
 */
export function ruleMayReplace(r: Pick<PastRow, 'categoryId' | 'categorySource'>): boolean {
  if (r.categorySource === null) return r.categoryId === null
  return r.categorySource !== 'USER'
}

/** ruleMayReplace as a Prisma filter, for the read and again in the write. */
export const RULE_REPLACEABLE: Prisma.TransactionWhereInput = {
  OR: [
    { categorySource: null, categoryId: null },
    { categorySource: { in: ['RULE', 'IMPORT', 'AI'] } },
  ],
}

/**
 * The write's filter for a rule run: the chosen ids, still replaceable. A row
 * re-filed by hand between the read and the write is skipped, not overwritten.
 */
export function ruleUpdateWhere(
  userId: string,
  ids: readonly string[]
): Prisma.TransactionWhereInput {
  return { userId, id: { in: [...ids] }, ...RULE_REPLACEABLE }
}

/** Transfer-like categories a paired row may be re-filed under. */
const PAIR_SAFE: ReadonlySet<CategoryType> = new Set(['TRANSFER', 'INVESTMENT'])

/**
 * The ids of past rows a rule should recategorise: rows it matches that are not
 * already in its category. A category the user chose by hand
 * (`categorySource = USER`) is never overwritten, and a row the importer paired
 * with its other half (review flag `PAIRED`) keeps its Transfer, Investments or
 * Credit Card Payment category unless the rule itself files into a TRANSFER or
 * INVESTMENT category: pairing outranks rules, as it does during import.
 *
 * `otherRules` are the user's other rules in use. A row one of them would file
 * (firstMatchingRule) is left to it, so a run gives the row the category sync
 * and import would. On a tie the rule being applied wins.
 */
export function rowsToRecategorise(
  rule: MatchableRule,
  rows: readonly PastRow[],
  ruleCategoryType?: CategoryType,
  otherRules: readonly MatchableRule[] = []
): string[] {
  const pairedOk = ruleCategoryType !== undefined && PAIR_SAFE.has(ruleCategoryType)
  return rows
    .filter(
      (r) =>
        ruleMayReplace(r) &&
        (pairedOk || !r.reviewFlags?.includes(PAIRED_FLAG)) &&
        r.categoryId !== rule.categoryId &&
        matchRule(rule, r) &&
        firstMatchingRule([rule, ...otherRules], r) === rule
    )
    .map((r) => r.id)
}
