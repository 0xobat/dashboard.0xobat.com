import type { BudgetBucket, BudgetLevel, CategoryType, CategoryVariability } from '@prisma/client'
import { normaliseName } from '@/lib/import/normalise'

/**
 * The starting category set: the groups and categories most people use, close
 * to Monarch's defaults, plus Subscriptions, Family Support, Government Fees,
 * one Business line and the Investments group. Pure data;
 * lib/import/seed-categories-run.ts writes it.
 */

type GroupKind = 'income' | 'expense' | 'transfer' | 'investment'

export interface SeedCategory {
  name: string
  variability: CategoryVariability | null
  rollover?: boolean
  /** Set on a new category only; a re-run never overrides the user's choice. */
  bucket?: BudgetBucket
}

export interface SeedGroup {
  name: string
  kind: GroupKind
  budgetLevel: BudgetLevel
  categories: SeedCategory[]
}

const fixed = (name: string): SeedCategory => ({ name, variability: 'FIXED' })
const flexible = (name: string): SeedCategory => ({ name, variability: 'FLEXIBLE' })
const nonMonthly = (name: string): SeedCategory => ({ name, variability: 'NON_MONTHLY' })
const plain = (name: string): SeedCategory => ({ name, variability: null })

export const SEED_GROUPS: SeedGroup[] = [
  {
    name: 'Income',
    kind: 'income',
    budgetLevel: 'CATEGORY',
    categories: [
      plain('Paychecks'),
      plain('Interest'),
      plain('Business Income'),
      plain('Other Income'),
      plain('Dividends & Capital Gains'),
    ],
  },
  {
    name: 'Housing',
    kind: 'expense',
    budgetLevel: 'CATEGORY',
    categories: [
      fixed('Rent'),
      fixed('Mortgage'),
      fixed('Utilities'),
      nonMonthly('Home Improvement'),
      nonMonthly('Home Miscellaneous'),
    ],
  },
  {
    name: 'Bills & Utilities',
    kind: 'expense',
    budgetLevel: 'CATEGORY',
    categories: [
      fixed('Family Support'),
      fixed('Phone'),
      fixed('Subscriptions'),
      fixed('Internet & Cable'),
    ],
  },
  {
    name: 'Auto & Transport',
    kind: 'expense',
    budgetLevel: 'CATEGORY',
    categories: [
      fixed('Auto Payment'),
      fixed('Public Transit'),
      flexible('Taxi & Ride Shares'),
      flexible('Gas'),
      flexible('Parking & Tolls'),
      nonMonthly('Auto Maintenance'),
    ],
  },
  {
    name: 'Gifts & Donations',
    kind: 'expense',
    budgetLevel: 'CATEGORY',
    categories: [fixed('Charity'), nonMonthly('Gifts')],
  },
  {
    name: 'Food & Dining',
    kind: 'expense',
    budgetLevel: 'CATEGORY',
    categories: [flexible('Restaurants & Bars'), flexible('Coffee Shops'), flexible('Groceries')],
  },
  {
    name: 'Travel & Lifestyle',
    kind: 'expense',
    budgetLevel: 'CATEGORY',
    categories: [
      nonMonthly('Travel & Vacation'),
      flexible('Entertainment & Recreation'),
      flexible('Personal'),
      flexible('Pets'),
      flexible('Fun Money'),
    ],
  },
  {
    name: 'Shopping',
    kind: 'expense',
    budgetLevel: 'CATEGORY',
    categories: [
      flexible('Shopping'),
      { name: 'Clothing', variability: 'FLEXIBLE', rollover: true },
      nonMonthly('Electronics'),
      flexible('Furniture & Housewares'),
    ],
  },
  {
    name: 'Education',
    kind: 'expense',
    budgetLevel: 'CATEGORY',
    categories: [fixed('Student Loans'), nonMonthly('Education')],
  },
  {
    name: 'Children',
    kind: 'expense',
    budgetLevel: 'CATEGORY',
    categories: [fixed('Child Care'), flexible('Child Activities')],
  },
  {
    name: 'Health & Wellness',
    kind: 'expense',
    budgetLevel: 'CATEGORY',
    categories: [nonMonthly('Medical'), nonMonthly('Dentist'), fixed('Fitness')],
  },
  {
    name: 'Financial',
    kind: 'expense',
    budgetLevel: 'CATEGORY',
    categories: [
      fixed('Loan Repayment'),
      nonMonthly('Financial & Legal Services'),
      fixed('Financial Fees'),
      flexible('Cash & ATM'),
      fixed('Insurance'),
      nonMonthly('Taxes'),
      flexible('Government Fees'),
    ],
  },
  {
    name: 'Other',
    kind: 'expense',
    budgetLevel: 'CATEGORY',
    categories: [flexible('Miscellaneous'), flexible('Uncategorized'), flexible('Check')],
  },
  {
    name: 'Business',
    kind: 'expense',
    budgetLevel: 'GROUP',
    categories: [flexible('Business Expenses')],
  },
  {
    name: 'Transfers',
    kind: 'transfer',
    budgetLevel: 'CATEGORY',
    categories: [
      plain('Transfer'),
      plain('Credit Card Payment'),
      plain('Balance Adjustments'),
      plain('Buy'),
      plain('Sell'),
    ],
  },
  {
    name: 'Investments',
    kind: 'investment',
    budgetLevel: 'CATEGORY',
    // In Build, so the bucket is not empty on a new hub.
    categories: [{ name: 'Investments', variability: null, bucket: 'BUILD' }],
  },
]

/**
 * A starting category's type: Income → INCOME, Transfers → TRANSFER, Investments → INVESTMENT,
 * any other expense category → FIXED when its variability is fixed, else PERSONAL.
 */
export function seedCategoryType(
  kind: GroupKind,
  variability: CategoryVariability | null
): CategoryType {
  switch (kind) {
    case 'income':
      return 'INCOME'
    case 'transfer':
      return 'TRANSFER'
    case 'investment':
      return 'INVESTMENT'
    case 'expense':
      return variability === 'FIXED' ? 'FIXED' : 'PERSONAL'
  }
}

/** A group's type: its kind's type; an expense group is FIXED only when every category is. */
export function seedGroupType(group: SeedGroup): CategoryType {
  if (group.kind !== 'expense') return seedCategoryType(group.kind, null)
  return group.categories.every((c) => c.variability === 'FIXED') ? 'FIXED' : 'PERSONAL'
}

/**
 * Categories from the app's original seed, keyed by normalised name, mapped to
 * the seed category that replaces them. Rules pointing at one are re-pointed;
 * rules on any other retired category are deactivated.
 */
export const LEGACY_CATEGORY_TARGETS: Record<string, string> = {
  [normaliseName('Salary/Job')]: 'Paychecks',
  [normaliseName('Family')]: 'Family Support',
  [normaliseName('Household')]: 'Rent',
  [normaliseName('Public Transportation')]: 'Public Transit',
  [normaliseName('Investment and Savings')]: 'Investments',
  [normaliseName('Crypto')]: 'Investments',
  [normaliseName('Other Investments')]: 'Investments',
  [normaliseName('Dining Out')]: 'Restaurants & Bars',
  [normaliseName('Entertainment')]: 'Entertainment & Recreation',
  [normaliseName('Health & Fitness')]: 'Fitness',
  [normaliseName('Legal/Financial Services')]: 'Financial & Legal Services',
  [normaliseName('Personal Care')]: 'Personal',
  [normaliseName('Travel')]: 'Travel & Vacation',
}
