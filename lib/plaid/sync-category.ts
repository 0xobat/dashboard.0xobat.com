import type { CategorySource } from '@prisma/client'
import { ruleMayReplace } from '../finance/apply-rule'

/**
 * A categoriser result: the category, the transfer flag, and who filed it.
 * RULE for a categorisation rule, IMPORT for Plaid's own category (the
 * source's category, as the importer marks Monarch's), AI for the model, null
 * when uncategorised. A rule run may later replace any of these; only USER is
 * kept (apply-rule.ts ruleMayReplace).
 */
export interface CategoryResult {
  categoryId: string | null
  isTransfer: boolean
  categorySource: CategorySource | null
}

type StoredCategory = { categoryId: string | null; categorySource: CategorySource | null }

/**
 * Whether a Plaid "modified" update should run the categoriser for a stored
 * row. A hand-set category (USER), a legacy row with a category but no marker,
 * and a row a rule already filed are kept as they are. A rule-filed row is not
 * re-checked even when Plaid renames the merchant: re-filing after a rule
 * changes is "apply to past" (lib/finance/apply-rule.ts), not the sync's job.
 */
export function mayRecategoriseOnModify(existing: StoredCategory): boolean {
  return ruleMayReplace(existing) && existing.categorySource !== 'RULE'
}

/**
 * The category fields a Plaid "modified" update writes over a stored row: an
 * empty row takes the new result; a row Plaid or the AI filed is replaced only
 * by a rule; everything else is left alone. A guess never makes an empty row a
 * transfer: the flag may have been switched off by hand (which also empties the
 * category), so the row stays for review.
 */
export function categoryUpdateForModified(
  existing: StoredCategory & { isTransfer: boolean },
  result: CategoryResult | undefined
): Partial<CategoryResult> {
  if (!result || result.categoryId === null || !mayRecategoriseOnModify(existing)) return {}
  if (result.categorySource === 'RULE') return result
  if (existing.categoryId !== null || (result.isTransfer && !existing.isTransfer)) return {}
  return result
}

/**
 * The stored rows a Plaid "modified" batch should categorise, split by what
 * they may take: `fill` rows are empty and take any answer (the AI included);
 * `ruleOnly` rows hold a Plaid or AI guess and take only a rule's answer, so
 * the AI is not asked for them. Everything else is left out.
 */
export function splitModifiedForCategorising<T extends StoredCategory>(
  stored: readonly T[]
): { fill: T[]; ruleOnly: T[] } {
  const fill: T[] = []
  const ruleOnly: T[] = []
  for (const row of stored) {
    if (!mayRecategoriseOnModify(row)) continue
    if (row.categoryId === null) fill.push(row)
    else ruleOnly.push(row)
  }
  return { fill, ruleOnly }
}

/** What the categoriser reads about one transaction (lib/plaid/categories.ts). */
export interface CategoriseInput {
  description: string
  originalDescription?: string
  plaidCategory?: string
  amount?: number
  accountId?: string
}

type StoredModified = StoredCategory & { plaidTransactionId: string | null; accountId: string }

/**
 * Categorise a Plaid "modified" batch: empty rows with the whole pipeline
 * (`ai: true`), rows holding a Plaid or AI guess with rules and Plaid's
 * mapping only (`ai: false`). The two calls run side by side and fail on
 * their own: a failed AI call never costs the rule-only rows their answer.
 * Returns the answers by Plaid transaction id.
 */
export async function categoriseModifiedRows(
  stored: readonly StoredModified[],
  inputFor: (plaidTransactionId: string) => Omit<CategoriseInput, 'accountId'> | undefined,
  categorise: (inputs: CategoriseInput[], options: { ai: boolean }) => Promise<CategoryResult[]>,
  onError: (error: unknown) => void
): Promise<Map<string, CategoryResult>> {
  const out = new Map<string, CategoryResult>()
  const { fill, ruleOnly } = splitModifiedForCategorising(stored)
  const run = async (rows: StoredModified[], ai: boolean) => {
    const batch = rows.flatMap((row) => {
      const input = row.plaidTransactionId ? inputFor(row.plaidTransactionId) : undefined
      return input
        ? [{ id: row.plaidTransactionId!, input: { ...input, accountId: row.accountId } }]
        : []
    })
    if (batch.length === 0) return
    try {
      const results = await categorise(
        batch.map((b) => b.input),
        { ai }
      )
      batch.forEach((b, n) => {
        const result = results[n]
        if (result) out.set(b.id, result)
      })
    } catch (error) {
      onError(error)
    }
  }
  await Promise.all([run(fill, true), run(ruleOnly, false)])
  return out
}
