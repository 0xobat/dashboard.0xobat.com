import { readTimeZone } from '@/lib/finance/user-settings'
import type {
  Account,
  BudgetLevel,
  CategoryType,
  BudgetBucket,
  CategoryVariability,
  NWSnapshot,
  Prisma,
} from '@prisma/client'
import { prisma, serialize } from '@/lib/prisma'
import { TransactionFilters } from '@/types/finance'
import { isCalendarDay } from '@/lib/finance/calendar-day'
import { baseAmountConverter, convertWithRates, BASE_CURRENCY } from '@/lib/finance/currency'
import { getExchangeRates } from '@/lib/finance/fx-rates'
import { isLiability } from '@/lib/finance/account-types'
import type { BaseSnapshot } from '@/lib/finance/account-totals'
import { earlierSnapshots, groupSnapshotMonths } from '@/lib/finance/snapshot-months'
import {
  completeMonthsBefore,
  savingsRateFrom,
  type LedgerRow,
  type SavingsRate,
} from '@/lib/finance/runway'

/**
 * Session-free finance reads (design.md §2.2).
 *
 * Every function takes an explicit `userId` and scopes its Prisma query by it.
 * Session-free by design — these run from bearer-guarded API routes where no
 * Supabase session exists, so do NOT add `getCurrentUserId` here (same rule as
 * lib/plaid/sync-all.ts).
 *
 * The server actions in `actions/finance/*` call into this module with their
 * own `getCurrentUserId()`-resolved userId — the logic lives here once, so the
 * dashboard and the agent can never compute different numbers.
 */

// ============================================================================
// REPORT FILTER
// ============================================================================

/**
 * The transactions that count: live-sync rows (no import batch) and rows from a
 * PUBLISHED batch. Staged and discarded imports appear in no report, screen or
 * agent read. Spread into every transaction `where` used for display or totals.
 */
export function countedInReports(): Prisma.TransactionWhereInput {
  return { OR: [{ importBatchId: null }, { importBatch: { status: 'PUBLISHED' } }] }
}

/**
 * The user's transaction amounts in BASE_CURRENCY, by each account's currency
 * (baseAmountConverter). Load once per request, before summing ledger rows,
 * and pass each row's date so it converts at its own month's rate.
 */
export async function loadBaseAmount(userId: string) {
  const [accounts, rates] = await Promise.all([
    prisma.account.findMany({ where: { userId }, select: { id: true, currency: true } }),
    getExchangeRates(),
  ])
  return baseAmountConverter(accounts, rates)
}

// ============================================================================
// USER RESOLUTION
// ============================================================================

/**
 * The finance API cannot tell whom it acts for. A setup problem the caller can
 * fix, so its message is safe to return (financeErrorResponse), unlike other errors.
 */
export class FinanceUserUnresolved extends Error {
  readonly code = 'FINANCE_USER_UNRESOLVED'
}

/**
 * Resolve the userId the finance API acts for.
 *
 * `MCP_USER_ID` when set. Otherwise the one user who owns bank connections,
 * or, for a hub that only imports files, the one user who owns accounts. The
 * hub is for one person, so this is well-defined; it THROWS on none or on more
 * than one rather than picking. The caller never supplies a userId.
 */
export async function resolveFinanceUserId(): Promise<string> {
  const configured = process.env.MCP_USER_ID?.trim()
  if (configured) return configured

  const linked = await prisma.plaidItem.findMany({ distinct: ['userId'], select: { userId: true } })
  const rows =
    linked.length > 0
      ? linked
      : await prisma.account.findMany({ distinct: ['userId'], select: { userId: true } })
  const source = linked.length > 0 ? 'plaid_items' : 'accounts'

  if (rows.length === 0) {
    throw new FinanceUserUnresolved(
      'Cannot resolve finance user: no bank connections and no accounts yet. Connect a bank or add an account, or set MCP_USER_ID.'
    )
  }
  if (rows.length > 1) {
    console.error(`Cannot resolve finance user: ${rows.length} distinct users in ${source}.`)
    throw new FinanceUserUnresolved(
      'Cannot resolve finance user: more than one user has data on this server. Set MCP_USER_ID.'
    )
  }

  return rows[0]!.userId
}

// ============================================================================
// RETURN SHAPES (the HTTP contract — see design.md §2.3)
// ============================================================================

export interface CategoryRow {
  id: string
  name: string
  type: CategoryType
  sortOrder: number
  groupId: string | null
  variability: CategoryVariability | null
  /** Budget screen bucket; null falls back to type and variability. */
  bucket: BudgetBucket | null
  rollover: boolean
  excludeFromBudget: boolean
}

export interface CategoryGroupRow {
  id: string
  name: string
  type: CategoryType
  budgetLevel: BudgetLevel
  sortOrder: number
}

export interface SpendingByCategoryRow {
  categoryId: string
  categoryName: string
  categoryType: CategoryType
  total: number
  percentage: number
  transactionCount: number
}

/** One transaction as the reads return it (Decimal → number, Date → ISO string). */
export type FinanceTransaction = Awaited<ReturnType<typeof listTransactions>>[number]

export interface NetWorthMonth {
  month: string
  /** `baseBalance` is `balance` converted to BASE_CURRENCY. */
  snapshots: (NWSnapshot & { account: Account; baseBalance: number })[]
  /** Of `snapshots` only: what was saved for the month. */
  total: number
  /** Open accounts with no balance saved for the month, at their last earlier one. */
  carried: BaseSnapshot[]
}

/** The net worth headline (lib/finance/net-worth.ts loadNetWorth). */
export interface NetWorth {
  /** This month (the total is today's), YYYY-MM, or null when no account has a balance. */
  month: string | null
  /** Today's total from account balances. */
  total: number | null
  /** The month-end the change compares with. */
  previousMonth: string | null
  previousTotal: number | null
  changeAmount: number | null
  changePercent: number | null
}

export type { SavingsRate } from '@/lib/finance/runway'

export interface UncategorizedTransactions {
  /** Total backlog size — honest even when `transactions` is truncated by `take`. */
  count: number
  transactions: FinanceTransaction[]
}

// ============================================================================
// MONTH HELPERS
// ============================================================================

/** Half-open [start, next) bounds for a YYYY-MM month. Throws on bad input. */
function monthBounds(month: string): { startDate: Date; nextMonthStart: Date } {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error('Invalid month format')
  const parts = month.split('-').map(Number)
  const year = parts[0]!
  const monthNum = parts[1]!
  return {
    startDate: new Date(year, monthNum - 1, 1),
    nextMonthStart: new Date(year, monthNum, 1),
  }
}

// ============================================================================
// READS
// ============================================================================

/**
 * Every active category, flat and ordered by type then sortOrder.
 * Extracted from actions/finance/categories.ts getCategories, which now groups
 * this result for the UI rather than running its own query.
 *
 * The agent needs this to hold up its end of the write tools: both
 * `recategorizeTransaction` and `createCategorizationRule` take a categoryId
 * and reject an unknown one with CATEGORY_NOT_FOUND, and nothing else in the
 * read surface enumerates categories. `getSpendingByCategory` returns ids, but
 * only for categories with spend in the requested period — an income or
 * unused category never appears there.
 */
export async function listCategories(userId: string) {
  return prisma.category.findMany({
    where: { userId, isActive: true },
    orderBy: [{ type: 'asc' }, { sortOrder: 'asc' }],
  })
}

/**
 * The projection the finance API returns. Full rows carry userId and timestamps
 * the agent has no use for, and `getCategories` needs the full row for the UI —
 * so one query, narrowed here rather than duplicated as a second findMany.
 */
export function toCategoryRow(c: CategoryRow): CategoryRow {
  return {
    id: c.id,
    name: c.name,
    type: c.type,
    sortOrder: c.sortOrder,
    groupId: c.groupId,
    variability: c.variability,
    bucket: c.bucket,
    rollover: c.rollover,
    excludeFromBudget: c.excludeFromBudget,
  }
}

/** Active category groups, in screen order. */
export async function listCategoryGroups(userId: string): Promise<CategoryGroupRow[]> {
  return prisma.categoryGroup.findMany({
    where: { userId, isActive: true },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    select: { id: true, name: true, type: true, budgetLevel: true, sortOrder: true },
  })
}

/**
 * Every categorization rule with its category and account, highest priority
 * first. Moved from actions/categorization-rules.ts getRules.
 */
export async function listRules(userId: string) {
  const rules = await prisma.categorizationRule.findMany({
    where: { userId },
    include: {
      category: { select: { id: true, name: true, type: true } },
      account: { select: { id: true, name: true } },
    },
    orderBy: { priority: 'desc' },
  })
  return serialize(rules)
}

/**
 * The `where` for a filtered transaction list: counted rows only (live sync
 * and published imports), then each filter. Shared by listTransactions and
 * the bulk recategorise, so "the rows this filter lists" means one thing.
 */
export function transactionWhere(
  userId: string,
  filters?: TransactionFilters
): Prisma.TransactionWhereInput {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const where: any = { userId, ...countedInReports() }

  if (filters?.from && filters?.to && isCalendarDay(filters.from) && isCalendarDay(filters.to)) {
    // Drill-through from Reports cash flow: an inclusive day range, read in UTC.
    where.date = {
      gte: new Date(`${filters.from}T00:00:00.000Z`),
      lte: new Date(`${filters.to}T00:00:00.000Z`),
    }
  } else if (filters?.month) {
    const { startDate, nextMonthStart } = monthBounds(filters.month)
    where.date = { gte: startDate, lt: nextMonthStart }
  }

  if (filters?.categoryId) {
    where.categoryId = filters.categoryId
  }

  if (filters?.accountId) {
    where.accountId = filters.accountId
  }

  if (filters?.uncategorizedOnly) {
    where.categoryId = null
    where.isTransfer = false
  }

  if (filters?.direction === 'in') {
    where.amount = { gt: 0 }
  } else if (filters?.direction === 'out') {
    where.amount = { lt: 0 }
  }

  // Transfer filter
  if (filters?.transferFilter === 'only') {
    where.isTransfer = true
  } else if (filters?.transferFilter === 'exclude' || filters?.excludeTransfers) {
    where.isTransfer = false
  }

  // Hidden/excluded filter
  if (filters?.hiddenFilter === 'only') {
    where.isExcluded = true
  } else if (filters?.hiddenFilter === 'exclude') {
    where.isExcluded = false
  }

  // Filters that need their own OR go under AND: countedInReports() already
  // spreads an OR key.
  const and: Prisma.TransactionWhereInput[] = []
  if (filters?.categoryIds) and.push({ categoryId: { in: filters.categoryIds } })
  if (filters?.merchant) {
    and.push({ description: { contains: filters.merchant, mode: 'insensitive' } })
  }
  if (filters?.q) {
    and.push({
      OR: [
        { description: { contains: filters.q, mode: 'insensitive' } },
        { originalDescription: { contains: filters.q, mode: 'insensitive' } },
        { notes: { contains: filters.q, mode: 'insensitive' } },
      ],
    })
  }
  if (filters?.minAmount !== undefined) and.push({ amount: { gte: filters.minAmount } })
  if (filters?.maxAmount !== undefined) and.push({ amount: { lte: filters.maxAmount } })
  if (filters?.after) {
    const d = new Date(`${filters.after.date}T00:00:00.000Z`)
    and.push({ OR: [{ date: { lt: d } }, { date: d, id: { lt: filters.after.id } }] })
  }
  if (and.length > 0) where.AND = and

  return where
}

/**
 * List transactions with optional filters.
 * Extracted from actions/finance/transactions.ts getTransactions.
 */
export async function listTransactions(userId: string, filters?: TransactionFilters) {
  const where = transactionWhere(userId, filters)

  const [transactions, baseAmount] = await Promise.all([
    prisma.transaction.findMany({
      where,
      // id breaks ties within a day, so keyset pages never skip or repeat a row.
      orderBy: [{ date: 'desc' }, { id: 'desc' }],
      take: filters?.take,
      include: {
        category: true,
        account: true,
      },
    }),
    loadBaseAmount(userId),
  ])
  // `baseAmount` is what the screen adds up; `amount` stays in the account's currency.
  return serialize(
    transactions.map((t) => ({ ...t, baseAmount: baseAmount(t.accountId, t.amount, t.date) }))
  )
}

/**
 * Spending grouped by category for a month, sorted by total descending.
 * Extracted from actions/finance/reports.ts getCategoryBreakdown.
 */
export async function getSpendingByCategory(
  userId: string,
  month: string
): Promise<SpendingByCategoryRow[]> {
  const { startDate, nextMonthStart } = monthBounds(month)

  const [transactions, baseAmount] = await Promise.all([
    prisma.transaction.findMany({
      where: {
        userId,
        ...countedInReports(),
        date: { gte: startDate, lt: nextMonthStart },
        isExcluded: false,
        isTransfer: false,
        categoryId: { not: null },
      },
      include: { category: true },
    }),
    loadBaseAmount(userId),
  ])

  // Group by category
  const byCategory = new Map<
    string,
    {
      category: (typeof transactions)[0]['category']
      total: number
      count: number
    }
  >()

  for (const t of transactions) {
    if (!t.category) continue
    const amount = baseAmount(t.accountId, t.amount, t.date)
    const existing = byCategory.get(t.categoryId!)
    if (existing) {
      existing.total += amount
      existing.count++
    } else {
      byCategory.set(t.categoryId!, {
        category: t.category,
        total: amount,
        count: 1,
      })
    }
  }

  // Expenses are stored as NEGATIVE amounts, so summing them raw yields a
  // negative total and any `total > 0` guard zeroes every percentage. Sum by
  // magnitude instead so `totalSpend` is a positive denominator.
  // INCOME is not spend. Neither is TRANSFER — it is the user's own money moving
  // between their accounts, so counting it would inflate the denominator and
  // shrink every real category's share. Transfer rows are normally filtered out
  // by `isTransfer` before reaching here; this is the second line of defence.
  const totalSpend = Array.from(byCategory.values())
    .filter((b) => b.category?.type !== 'INCOME' && b.category?.type !== 'TRANSFER')
    .reduce((sum, b) => sum + Math.abs(b.total), 0)

  return Array.from(byCategory.values())
    .map((b) => ({
      categoryId: b.category!.id,
      categoryName: b.category!.name,
      categoryType: b.category!.type,
      total: b.total,
      // Share of total spend by magnitude. INCOME rows are excluded from
      // `totalSpend` but still returned, so their "share of spend" is not a
      // meaningful quantity — report 0 rather than a ratio against a
      // denominator they are not part of. Guard the zero-spend period too.
      percentage:
        b.category?.type !== 'INCOME' && b.category?.type !== 'TRANSFER' && totalSpend > 0
          ? (Math.abs(b.total) / totalSpend) * 100
          : 0,
      transactionCount: b.count,
    }))
    .sort((a, b) => b.total - a.total)
}

/** A month-end snapshot with its account, as the figures read it. */
export type SnapshotWithAccount = Prisma.NWSnapshotGetPayload<{ include: { account: true } }>

/**
 * The one snapshot read the net worth and review figures make. Narrow on
 * purpose: the review preview supplies its own (balances laid over in
 * memory), and any new read must be added here, where both must implement it.
 */
export interface SnapshotReader {
  nWSnapshot: {
    findMany(args: {
      where: Prisma.NWSnapshotWhereInput
      include: { account: true }
    }): Promise<SnapshotWithAccount[]>
  }
}

/**
 * Net worth history, newest month first, totals converted to the base currency
 * with liabilities subtracted.
 * Extracted from actions/finance/net-worth.ts getNWHistory.
 */
export async function getNetWorthHistory(
  userId: string,
  months?: number,
  /** markReviewed passes its transaction, so balances it just wrote count. */
  db: SnapshotReader = prisma
): Promise<NetWorthMonth[]> {
  // Every snapshot, then the latest `months` months. A row limit here once cut
  // the oldest month in half, so it summed only some of its accounts.
  const snapshots = await db.nWSnapshot.findMany({
    where: { userId },
    include: { account: true },
  })
  const byMonth = groupSnapshotMonths(snapshots, months)
  const rates = await getExchangeRates()

  const result = byMonth.map(([month, snaps]) => {
    // Each month end at that month's rate, so history never moves with today's.
    const convertedBalances = snaps.map((s) =>
      convertWithRates(Number(s.balance), s.account.currency, BASE_CURRENCY, rates, month)
    )
    return {
      month,
      snapshots: serialize(snaps).map((s, i) => ({ ...s, baseBalance: convertedBalances[i]! })),
      total: convertedBalances.reduce((sum, balance, i) => {
        return sum + (isLiability(snaps[i]!.account.type) ? -balance : balance)
      }, 0),
      carried: earlierSnapshots(snapshots, month).map((s) => ({
        baseBalance: convertWithRates(
          Number(s.balance),
          s.account.currency,
          BASE_CURRENCY,
          rates,
          month
        ),
        account: { type: s.account.type },
      })),
    }
  })

  return result.sort((a, b) => b.month.localeCompare(a.month))
}

/**
 * Savings rate over the last complete calendar months of the ledger.
 *
 * Deliberately NOT month-to-date. Income is lumpy and back-loaded — salary
 * lands mid-month while spending starts on the 1st — so an MTD rate divides by
 * whatever income happens to have arrived. A dollar of interest against a few
 * hundred of spending once rendered as a rate below -39,000%.
 * The guard there was `income > 0`, which prevents division by zero but not
 * division by a number too small to mean anything.
 *
 * The window is summed, not averaged per month: totalling income and spend
 * across the window and dividing once weights each month by its size. Averaging
 * the monthly rates instead would let one thin month dominate the result — the
 * same failure mode in slower motion.
 *
 * Three months by default: long enough to absorb an irregular month, short
 * enough to still track a change in behaviour. A longer window is steadier but
 * takes correspondingly longer to reflect one.
 *
 * Investments count as saved, not spent, so only FIXED + PERSONAL are treated
 * as outgoings. That matches the framing of "what I put away plus what was left
 * over"; the investment term cancels either way. Uncategorised rows count by
 * sign, as Reports cash flow does, so every screen shares one definition.
 */
export async function getSavingsRate(userId: string, months = 3): Promise<SavingsRate> {
  const window = completeMonthsBefore(new Date(), months, await readTimeZone(userId))
  const rows = await ledgerRows(userId, window, ['INCOME', 'FIXED', 'PERSONAL'], {
    uncategorised: true,
  })
  return savingsRateFrom(rows, window)
}

/**
 * Non-transfer, non-excluded ledger rows of the given category types, dated
 * within `months` (newest first, 'YYYY-MM', complete months only). Bounds are
 * UTC because `Transaction.date` is a bare @db.Date read back at UTC midnight.
 */
async function ledgerRows(
  userId: string,
  months: string[],
  types: CategoryType[],
  opts: { uncategorised?: boolean } = {}
): Promise<LedgerRow[]> {
  const oldest = months[months.length - 1]
  const newest = months[0]
  if (!oldest || !newest) return []

  const [oy, om] = oldest.split('-').map(Number) as [number, number]
  const [ny, nm] = newest.split('-').map(Number) as [number, number]

  const [transactions, baseAmount] = await Promise.all([
    prisma.transaction.findMany({
      where: {
        userId,
        ...countedInReports(),
        date: { gte: new Date(Date.UTC(oy, om - 1, 1)), lt: new Date(Date.UTC(ny, nm, 1)) },
        isTransfer: false,
        isExcluded: false,
        ...(opts.uncategorised
          ? // AND, not OR: countedInReports() already spreads an OR key.
            { AND: [{ OR: [{ categoryId: null }, { category: { type: { in: types } } }] }] }
          : { category: { type: { in: types } } }),
      },
      select: { date: true, accountId: true, amount: true, category: { select: { type: true } } },
    }),
    loadBaseAmount(userId),
  ])

  return transactions.map((t) => ({
    date: t.date,
    amount: baseAmount(t.accountId, t.amount, t.date),
    categoryType: t.category?.type ?? null,
  }))
}

/**
 * Count of transactions still needing a category.
 * Extracted from actions/finance/categories.ts getUncategorizedCount — note the
 * inclusive `lte` end bound, which is that function's original behaviour.
 */
export async function countUncategorizedTransactions(
  userId: string,
  month?: string
): Promise<number> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const where: any = {
    userId,
    ...countedInReports(),
    categoryId: null,
    isTransfer: false,
    isExcluded: false,
  }

  if (month) {
    if (!/^\d{4}-\d{2}$/.test(month)) throw new Error('Invalid month format')
    const parts = month.split('-').map(Number)
    const year = parts[0]!
    const monthNum = parts[1]!
    // UTC bounds: `date` is a bare @db.Date that Prisma reads at UTC midnight,
    // so local-midnight bounds only line up because the server runs UTC.
    const startDate = new Date(Date.UTC(year, monthNum - 1, 1))
    const endDate = new Date(Date.UTC(year, monthNum, 0))
    where.date = { gte: startDate, lte: endDate }
  }

  return prisma.transaction.count({ where })
}

/**
 * Transactions still needing a category, newest first, with the total count so
 * a truncated list is still honest about the size of the backlog.
 */
export async function listUncategorizedTransactions(
  userId: string,
  opts?: { month?: string; take?: number }
): Promise<UncategorizedTransactions> {
  const [count, transactions] = await Promise.all([
    countUncategorizedTransactions(userId, opts?.month),
    listTransactions(userId, {
      month: opts?.month,
      uncategorizedOnly: true,
      hiddenFilter: 'exclude',
      take: opts?.take,
    }),
  ])

  return { count, transactions }
}
