import { Transaction, Category, Account, CategoryType, NWSnapshot } from '@prisma/client'

// CSV parsing types
export interface CSVRow {
  date: string
  description: string
  amount: number
}

export interface ParsedTransaction {
  date: Date
  description: string
  originalDescription: string
  amount: number
  suggestedCategoryId?: string
  suggestedCategoryName?: string
  isTransfer: boolean
  isDuplicate: boolean
  isExcluded: boolean
  matchedRule?: string
}

// Report types
export interface CashflowSummary {
  month: string
  income: number
  fixed: number
  investment: number
  personal: number
  netCashflow: number
}

export interface CategoryBreakdown {
  categoryId: string
  categoryName: string
  categoryType: CategoryType
  total: number
  percentage: number
  transactionCount: number
}

// Transaction with relations
export type TransactionWithRelations = Transaction & {
  category: Category | null
  account: Account
  /** `amount` in the base currency, at the rate of the transaction's month. */
  baseAmount?: number
}

// Account with latest snapshot
export type AccountWithSnapshot = Account & {
  latestSnapshot?: NWSnapshot | null
}

// Upload result
export interface UploadResult {
  success: boolean
  data: ParsedTransaction[]
  duplicateCount: number
  transferCount: number
  totalCount: number
}

// Categories grouped by type
export interface GroupedCategories {
  INCOME: Category[]
  FIXED: Category[]
  INVESTMENT: Category[]
  PERSONAL: Category[]
  TRANSFER: Category[]
}

// Transaction filters
export interface TransactionFilters {
  month?: string
  /** Inclusive `YYYY-MM-DD` range (UTC). When both are set they replace `month`. */
  from?: string
  to?: string
  categoryId?: string
  /** Only rows whose category is one of these (resolved from `section`). */
  categoryIds?: string[]
  /**
   * Only the Budget screen's flexible spending: the server action resolves it
   * to the FLEXIBLE section's categories and leaves transfers out.
   */
  section?: 'FLEXIBLE'
  accountId?: string
  uncategorizedOnly?: boolean
  /** 'in' keeps money in only, 'out' money out only (Reports uncategorised links). */
  direction?: 'in' | 'out'
  // Transfer filter: 'all' = show all, 'only' = transfers only, 'exclude' = no transfers
  transferFilter?: 'all' | 'only' | 'exclude'
  // Hidden filter: 'all' = show all, 'only' = hidden only, 'exclude' = no hidden
  hiddenFilter?: 'all' | 'only' | 'exclude'
  // Deprecated - use transferFilter instead
  excludeTransfers?: boolean
  // Optional cap on number of rows returned (applied at the Prisma layer)
  take?: number
  /** Merchant text (the row's description) contains this, any case. */
  merchant?: string
  /** Description, statement text or notes contain this, any case. */
  q?: string
  /** Signed amount bounds, inclusive (money out negative). */
  minAmount?: number
  maxAmount?: number
  /** Keyset page start: rows strictly after this one in date-desc, id-desc order. */
  after?: { date: string; id: string }
}

// NW Snapshot input
export interface NWSnapshotInput {
  accountId: string
  balance: number
  notes?: string
}
