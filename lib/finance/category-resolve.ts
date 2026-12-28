import type { CategoryType } from '@prisma/client'
import { normaliseName } from '@/lib/import/normalise'

/**
 * The one place an automatic path (Plaid fallback, AI categoriser, rules, the
 * import pipeline) turns a category name or id into the id it assigns. A hidden
 * (`isActive: false`) category is never returned: the row stays uncategorised
 * and lands in "Needs review" instead of on a category the screens no longer
 * offer. Pure; callers pass the user's categories, hidden ones included or not.
 */

export interface ResolvableCategory {
  id: string
  name: string
  type: CategoryType
  isActive: boolean
}

/**
 * Plaid PFC v2 primary category → current seed category name
 * (lib/finance/seed-categories.ts). A primary with no clear single target maps
 * to null and is left to the AI or the review queue:
 * - LOAN_PAYMENTS covers credit card payments (a transfer) and loan repayments
 *   (spending), so the primary alone cannot tell them apart.
 * - RENT_AND_UTILITIES mixes rent, phone, internet and hydro, which are four
 *   separate seed categories.
 * - GOVERNMENT_AND_NON_PROFIT mixes donations, taxes and government fees.
 * - GENERAL_SERVICES mixes insurance, education, auto service and more.
 */
export const PFC_CATEGORY_TARGETS: Readonly<Record<string, string | null>> = {
  INCOME: 'Paychecks',
  TRANSFER_IN: 'Transfer',
  TRANSFER_OUT: 'Transfer',
  LOAN_PAYMENTS: null,
  BANK_FEES: 'Financial Fees',
  RENT_AND_UTILITIES: null,
  TRANSPORTATION: 'Taxi & Ride Shares',
  FOOD_AND_DRINK: 'Restaurants & Bars',
  GENERAL_MERCHANDISE: 'Shopping',
  ENTERTAINMENT: 'Entertainment & Recreation',
  PERSONAL_CARE: 'Personal',
  MEDICAL: 'Medical',
  GOVERNMENT_AND_NON_PROFIT: null,
  GENERAL_SERVICES: null,
  HOME_IMPROVEMENT: 'Home Miscellaneous',
  TRAVEL: 'Travel & Vacation',
}

/** The id when it names an active category, else null. */
export function activeCategoryById(
  categories: readonly ResolvableCategory[],
  id: string | null | undefined
): string | null {
  if (!id) return null
  return categories.find((c) => c.id === id && c.isActive)?.id ?? null
}

/**
 * The active category with this name (normalised, so case and punctuation do
 * not matter), preferring one of `type` when given, since a name may exist
 * under two types ("Reimbursements"). Null when only a hidden category, or
 * none, has the name.
 */
export function activeCategoryByName(
  categories: readonly ResolvableCategory[],
  name: string | null | undefined,
  type?: CategoryType | string
): string | null {
  const key = normaliseName(name ?? '')
  if (!key) return null
  const named = categories.filter((c) => c.isActive && normaliseName(c.name) === key)
  return (named.find((c) => c.type === type) ?? named[0])?.id ?? null
}

/** The Plaid fallback category for a PFC primary, or null. */
export function pfcFallbackCategoryId(
  categories: readonly ResolvableCategory[],
  pfcPrimary: string | null | undefined
): string | null {
  if (!pfcPrimary || !Object.hasOwn(PFC_CATEGORY_TARGETS, pfcPrimary)) return null
  return activeCategoryByName(categories, PFC_CATEGORY_TARGETS[pfcPrimary])
}

/** The rules that may assign a category: those whose category is active. */
export function usableRules<R extends { categoryId: string }>(
  rules: readonly R[],
  categories: readonly ResolvableCategory[]
): R[] {
  const active = new Set(categories.filter((c) => c.isActive).map((c) => c.id))
  return rules.filter((r) => active.has(r.categoryId))
}

// ---------------------------------------------------------------------------
// AI prompt, built from the user's active categories
// ---------------------------------------------------------------------------

const PROMPT_TYPES: { type: CategoryType; label: string }[] = [
  { type: 'INCOME', label: 'money coming in - positive amounts' },
  { type: 'FIXED', label: 'recurring necessary expenses - negative amounts' },
  { type: 'INVESTMENT', label: 'money going to savings/investments - negative amounts' },
  { type: 'PERSONAL', label: 'discretionary spending - negative amounts' },
  { type: 'TRANSFER', label: 'money moving between own accounts - not income or spending' },
]

/** The "Available Categories" section: active categories only, by type. */
export function buildCategoryReference(categories: readonly ResolvableCategory[]): string {
  const active = categories.filter((c) => c.isActive)
  const sections = PROMPT_TYPES.map(({ type, label }) => {
    const names = active.filter((c) => c.type === type).map((c) => `- ${c.name}`)
    return `### ${type} (${label})\n${names.join('\n')}`
  })
  return `## Available Categories\n\n${sections.join('\n\n')}`
}

/** Merchant hints, each naming a current seed category. */
const HINTS: { match: string; category: string }[] = [
  { match: 'Wealthsimple, Questrade', category: 'Investments' },
  { match: 'Public transit, transit passes and fare cards', category: 'Public Transit' },
  { match: 'Bell, Rogers, Telus, Fido, Koodo', category: 'Phone' },
  { match: 'United Way, Red Cross, charities', category: 'Charity' },
  {
    match: 'Restaurant names, food delivery (UberEats, DoorDash, SkipTheDishes)',
    category: 'Restaurants & Bars',
  },
  { match: 'Uber, Lyft (rides not food)', category: 'Taxi & Ride Shares' },
  { match: 'Amazon (unless clearly something else)', category: 'Shopping' },
  { match: 'Netflix, Spotify, Disney+, Apple subscriptions', category: 'Subscriptions' },
  { match: 'Grocery stores (Loblaws, Sobeys, Metro, Walmart, No Frills)', category: 'Groceries' },
  { match: 'Gym memberships', category: 'Fitness' },
  { match: 'Starbucks, Tim Hortons, coffee shops', category: 'Coffee Shops' },
]

/**
 * The merchant hint lines for the prompt. A hint whose category is hidden or
 * missing is left out, so the model is never pointed at a name that would not
 * resolve.
 */
export function categorizationHints(categories: readonly ResolvableCategory[]): string {
  return HINTS.flatMap(({ match, category }) => {
    const id = activeCategoryByName(categories, category)
    const c = id ? categories.find((x) => x.id === id) : undefined
    return c ? [`- ${match} → ${c.name} (${c.type})`] : []
  }).join('\n')
}
